"""Decode task heads into the host's edit contract; no whole-text diff or approval authority."""
import torch
from .data import Unsupported, prepare_source, masked_context, unit_range
from .model import ROLES, RELATIONS, MODALITIES, OUTCOMES, QUESTIONS
from .sequence import decode_sequence, decode_edits


def envelope(request):
    return {"schemaVersion": 1, "jobId": request["jobId"],
        "source": {key: request["source"][key] for key in ("id", "revision", "digest")}}


def bio_spans(labels, max_spans):
    spans = []
    for role in range(len(ROLES)):
        start = None
        for position in range(len(labels) + 1):
            tag = int(labels[position, role]) if position < len(labels) else 0
            if start is not None and tag != 2:
                spans.append((start, position, role))
                start = None
            # An orphan I starts a span. This repairs BIO syntax, never the underlying text.
            if tag == 1 or (tag == 2 and start is None):
                start = position
        if len(spans) > max_spans:
            raise Unsupported("length", "Predicted spans exceed the configured candidate budget.")
    return spans


def obligation_frame(item, spans, heads):
    parent = list(range(len(spans)))
    def root(i):
        while parent[i] != i:
            i = parent[i]
        return i
    scores = heads["relation"].sigmoid()
    for a, (_, _, role) in enumerate(spans):
        for b in range(a):
            # Same-node is symmetric. Require agreement; group only evidence of the same role.
            if role == spans[b][2] and scores[a, b, -1] >= .5 and scores[b, a, -1] >= .5:
                parent[root(a)] = root(b)
    groups = {}
    for i in range(len(spans)):
        groups.setdefault(root(i), []).append(i)
    nodes, questions, member_ids = [], [], {}
    for members in groups.values():
        role = ROLES[spans[members[0]][2]]
        evidence = [{"start": item.boundary_ids[spans[i][0]], "end": item.boundary_ids[spans[i][1]]} for i in members]
        if role == "unresolved":
            kind = int(heads["question"][members].mean(0).argmax())
            questions.append({"id": f"q{len(questions)}", "question": QUESTIONS[kind], "evidence": evidence})
        else:
            node = {"id": f"n{len(nodes)}", "role": role, "evidence": evidence}
            if role == "action":
                node["modality"] = MODALITIES[int(heads["modality"][members].mean(0).argmax())]
            nodes.append(node)
            for i in members:
                member_ids[i] = node["id"]
    edges = set()
    for a, source in member_ids.items():
        for b, target in member_ids.items():
            if source == target:
                continue
            for kind in range(len(RELATIONS) - 1):
                if scores[a, b, kind] >= .5:
                    edges.add((RELATIONS[kind], source, target))
    relations = [{"id": f"r{i}", "kind": kind, "from": source, "to": target}
        for i, (kind, source, target) in enumerate(sorted(edges))]
    return {"source": envelope(item.request)["source"], "nodes": nodes, "relations": relations, "unresolved": questions}


def protect_plan(item, keep, lengths):
    for literal in item.request["source"]["protectedLiterals"]:
        start, end = unit_range(item, literal["range"])
        if any(keep[start:end]) or any(lengths[start + 1:end]):
            raise Unsupported("coverage", "The predicted plan would alter a protected source occurrence.")


def compile_edits(item, keep, fragments):
    """Compile a monotonic plan directly. Kept units remain untouched host copies."""
    edits, index, consumed_gap = [], 0, -1
    while index <= len(keep):
        if index < len(keep) and keep[index] == 1:
            start = index
            text = "" if consumed_gap == index else fragments[index]
            while index < len(keep) and keep[index] == 1:
                index += 1
                text += fragments[index]
            edit = {"id": f"e{len(edits)}", "kind": "replace" if text else "delete",
                "range": {"start": item.boundary_ids[start], "end": item.boundary_ids[index]}}
            if text:
                edit["content"] = [{"kind": "text", "text": text}]
            edits.append(edit)
            consumed_gap = index
        else:
            if consumed_gap != index and fragments[index]:
                edits.append({"id": f"e{len(edits)}", "kind": "insert", "at": item.boundary_ids[index],
                    "content": [{"kind": "text", "text": fragments[index]}]})
            index += 1
    text = "".join(fragments[i] + (item.units[i] if keep[i] == 0 else "") for i in range(len(keep))) + fragments[-1]
    # Host rejects no-op proposals too. Do not pretend a regenerated identical string was an edit.
    return edits if text != item.request["source"]["text"] else []


def decode_plan(model, tokenizer, item, output, *, span_output=None, insertion_output=None, parse_only=False):
    """Optional logits are used by contract tests, never by the production worker."""
    labels = decode_sequence(output["roles"], model.bio_transitions) if model.recipe.structured_spans else output["roles"].argmax(-1)
    spans = bio_spans(labels, model.recipe.max_spans)
    heads = span_output if span_output is not None else model.span_heads(output["units"], spans)
    frame = obligation_frame(item, spans, heads)
    base = {**envelope(item.request), "obligations": frame}
    if parse_only:
        return {**base, "kind": "unchanged"}
    outcome = OUTCOMES[int(output["outcome"].argmax())]
    # Extracted ambiguity takes precedence over a rewrite, with source-backed questions only.
    if outcome == "needs-context" or frame["unresolved"]:
        if not frame["unresolved"]:
            raise Unsupported("coverage", "Clarification was predicted without a source-backed question.")
        return {**base, "kind": "needs-context", "questions": frame["unresolved"]}
    if outcome == "unchanged":
        return {**base, "kind": "unchanged"}
    keep = (decode_edits(output["edit"], model.edit_transitions) if model.recipe.rewrite_refinement else output["edit"].argmax(-1)).tolist()
    lengths = output["length"].argmax(-1).tolist()
    protect_plan(item, keep, lengths)
    fragments = [""] * len(lengths)
    if any(lengths):
        ids, positions, owners = masked_context(item, keep, lengths, tokenizer, model.recipe)
        logits = insertion_output if insertion_output is not None else model.insertion_logits(ids.to(item.ids.device), positions, model.insertion_context(output, keep, owners))
        tokens = logits.argmax(-1).tolist()
        if len(tokens) != len(positions) or any(token in tokenizer.all_special_ids for token in tokens):
            raise Unsupported("coverage", "The insertion head predicted an invalid fragment.")
        for gap in set(owners):
            selected = [token for token, owner in zip(tokens, owners) if owner == gap]
            fragment = tokenizer.decode(selected, clean_up_tokenization_spaces=False)
            # Invalid UTF-8 byte sequences can decode to replacement characters; require exact token round-trip.
            if not fragment or tokenizer.encode(fragment, add_special_tokens=False) != selected:
                raise Unsupported("coverage", "An insertion does not round-trip through the tokenizer exactly.")
            fragments[gap] = fragment
    edits = compile_edits(item, keep, fragments)
    return {**base, "kind": "proposal", "edits": edits} if edits else {**base, "kind": "unchanged"}


@torch.inference_mode()
def infer(model, tokenizer, request, *, parse_only=False):
    model.eval()
    try:
        item = prepare_source(request, tokenizer, model.recipe).to(next(model.parameters()).device)
        return decode_plan(model, tokenizer, item, model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes),
                           parse_only=parse_only)
    except Unsupported as error:
        return {**envelope(request), "kind": "unsupported", "reason": error.reason, "message": str(error)}
