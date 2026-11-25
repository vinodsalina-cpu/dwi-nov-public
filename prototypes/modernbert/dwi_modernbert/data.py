"""Align the host's UTF-16 source units to tokenizer offsets without re-tokenizing copied output."""
from dataclasses import dataclass, fields
import json
from pathlib import Path
import unicodedata

import torch
from .model import ROLES, RELATIONS, MODALITIES, OUTCOMES, QUESTION_KINDS


class Unsupported(ValueError):
    def __init__(self, reason, message):
        super().__init__(message)
        self.reason = reason


@dataclass
class Prepared:
    request: dict
    ids: torch.Tensor
    pooling: torch.Tensor
    coordinates: torch.Tensor
    units: list
    boundary_ids: list
    unit_bytes: torch.Tensor | None = None
    outcome: torch.Tensor | None = None
    keep: torch.Tensor | None = None
    lengths: torch.Tensor | None = None
    roles: torch.Tensor | None = None
    spans: list | None = None
    relations: torch.Tensor | None = None
    modalities: torch.Tensor | None = None
    questions: torch.Tensor | None = None
    masked_ids: torch.Tensor | None = None
    mask_positions: list | None = None
    mask_owners: list | None = None
    insert_labels: torch.Tensor | None = None

    def to(self, device):
        for field in fields(self):
            value = getattr(self, field.name)
            if isinstance(value, torch.Tensor):
                setattr(self, field.name, value.to(device))
        return self


def encode_text(text, tokenizer, recipe):
    encoded = tokenizer(text, return_offsets_mapping=True, truncation=False, add_special_tokens=True)
    if len(encoded["input_ids"]) > recipe.max_tokens:
        raise Unsupported("length", "The complete request or insertion pass exceeds the configured token budget.")
    return encoded


def prepare_source(request, tokenizer, recipe):
    if request.get("schemaVersion") != 1 or not request.get("jobId"):
        raise ValueError("Invalid edit request envelope.")
    source = request["source"]
    text = source["text"]
    # Tokenizer offsets are Python character indices. Host boundaries are UTF-16 code units.
    utf16 = [0]
    for char in text:
        if 0xD800 <= ord(char) <= 0xDFFF:
            raise Unsupported("coverage", "Isolated Unicode surrogates are not supported by the tokenizer.")
        utf16.append(utf16[-1] + (2 if ord(char) > 0xFFFF else 1))
    py_index = {offset: i for i, offset in enumerate(utf16)}
    boundaries = source["boundaries"]
    offsets = [item["offset"] for item in boundaries]
    if not text or not offsets or offsets != sorted(set(offsets)) or offsets[0] != 0 or offsets[-1] != utf16[-1] or any(offset not in py_index for offset in offsets):
        raise Unsupported("coverage", "Source boundaries must cover a nonempty complete Unicode string.")
    if len(boundaries) - 1 > recipe.max_units:
        raise Unsupported("length", "Complete source exceeds the configured source-unit budget.")
    boundary_ids = [item["id"] for item in boundaries]
    if len(set(boundary_ids)) != len(boundary_ids):
        raise ValueError("Duplicate source boundary IDs.")
    units = [text[py_index[a]:py_index[b]] for a, b in zip(offsets, offsets[1:])]
    encoded = encode_text(text, tokenizer, recipe)
    tokens = [(utf16[a], utf16[b]) for a, b in encoded["offset_mapping"]]
    usable = [i for i, (a, b) in enumerate(tokens) if b > a]
    if not usable:
        raise Unsupported("coverage", "The tokenizer returned no source-aligned tokens.")
    pooling = torch.zeros(len(units), len(tokens))
    coordinates = []
    protected = [(offsets[boundary_ids.index(literal["range"]["start"])], offsets[boundary_ids.index(literal["range"]["end"])])
        for literal in source["protectedLiterals"]]
    for row, (a, b) in enumerate(zip(offsets, offsets[1:])):
        covering = [i for i in usable if tokens[i][0] < b and tokens[i][1] > a]
        # Some fast tokenizers trim whitespace. Keep those host units and use nearest context.
        if not covering:
            covering = [min(usable, key=lambda i: max(tokens[i][0] - b, a - tokens[i][1], 0))]
        pooling[row, covering] = 1 / len(covering)
        start, end = tokens[covering[0]]
        features = [a / utf16[-1], b / utf16[-1], (a - start) / (end - start), (b - start) / (end - start)]
        if recipe.feature_version == 2:
            unit = units[row]
            word = any(char.isalnum() for char in unit)
            previous_word = row > 0 and any(char.isalnum() for char in units[row - 1])
            next_word = row + 1 < len(units) and any(char.isalnum() for char in units[row + 1])
            features.extend([float(unit.isspace()), float(word),
                float(all(unicodedata.category(char).startswith("P") for char in unit)),
                float(a == min(tokens[i][0] for i in covering)), float(b == max(tokens[i][1] for i in covering)),
                float(word and not previous_word), float(word and not next_word),
                float(any(left <= a and b <= right for left, right in protected))])
        coordinates.append(features)
    bytes_per_unit = [[byte + 1 for byte in unit.encode("utf-8")] for unit in units]
    width = max(map(len, bytes_per_unit))
    unit_bytes = torch.tensor([row + [0] * (width - len(row)) for row in bytes_per_unit])
    return Prepared(request, torch.tensor([encoded["input_ids"]]), pooling, torch.tensor(coordinates), units, boundary_ids, unit_bytes)


def unit_range(item, value):
    try:
        start, end = item.boundary_ids.index(value["start"]), item.boundary_ids.index(value["end"])
    except (ValueError, KeyError) as error:
        raise ValueError("Annotation references an unknown host boundary.") from error
    if start >= end:
        raise ValueError("Annotation evidence must be nonempty.")
    return start, end


def plan_from_contract(item, result):
    """Lower gold operations to monotonic KEEP/DELETE plus generated gap fragments; never infer a diff."""
    keep, insertions = [0] * len(item.units), [""] * (len(item.units) + 1)
    if result["kind"] != "proposal":
        return keep, insertions
    ordered = sorted(result["edits"], key=lambda edit: item.boundary_ids.index(edit.get("at", edit.get("range", {}).get("start"))))
    cursor, previous_start = 0, -1
    for edit in ordered:
        if edit["kind"] == "insert":
            start = end = item.boundary_ids.index(edit["at"])
        else:
            start, end = unit_range(item, edit["range"])
        if start < cursor or start == previous_start:
            raise ValueError("Conflicting training edits.")
        cursor, previous_start = end, start
        keep[start:end] = [1] * (end - start)
        insertion_at = start
        for piece in edit.get("content", []):
            if piece["kind"] == "text":
                insertions[insertion_at] += piece["text"]
            elif piece["kind"] == "copy":
                left, right = unit_range(item, piece["range"])
                if left < insertion_at or right > end or edit["kind"] == "insert":
                    raise Unsupported("coverage", "This monotonic prototype cannot relocate or duplicate source copies.")
                keep[left:right] = [0] * (right - left)
                insertion_at = right
            else:
                raise ValueError("Unknown content piece.")
    return keep, insertions


def masked_context(item, keep, lengths, tokenizer, recipe):
    if len(keep) != len(item.units) or len(lengths) != len(item.units) + 1:
        raise ValueError("Incorrect plan dimensions.")
    text, slots, owners = "", [], []
    for gap, count in enumerate(lengths):
        if count < 0 or count > recipe.max_insert_tokens:
            raise Unsupported("coverage", "An insertion exceeds the trained gap-length vocabulary.")
        for _ in range(count):
            start = len(text)
            text += tokenizer.mask_token
            slots.append((start, len(text)))
            owners.append(gap)
        if gap < len(keep) and keep[gap] == 0:
            text += item.units[gap]
    encoded = encode_text(text, tokenizer, recipe)
    # ModernBERT's AddedToken has lstrip=True: a mask's offset can include preceding
    # whitespace. Match the recorded insertion occurrence inside that token's range,
    # never all mask IDs (the retained source may contain a literal [MASK]).
    positions = []
    for start, end in slots:
        matches = [i for i, (a, b) in enumerate(encoded["offset_mapping"])
            if encoded["input_ids"][i] == tokenizer.mask_token_id and a <= start and b >= end]
        if len(matches) != 1 or matches[0] in positions:
            raise Unsupported("coverage", "The tokenizer did not preserve inserted mask boundaries.")
        positions.append(matches[0])
    return torch.tensor([encoded["input_ids"]]), positions, owners


def prepare_example(row, tokenizer, recipe):
    item = prepare_source(row["request"], tokenizer, recipe)
    result = row["result"]
    source = row["request"]["source"]
    ref = {key: source[key] for key in ("id", "revision", "digest")}
    if result.get("jobId") != row["request"]["jobId"] or result.get("source") != ref:
        raise ValueError("Training result/source mismatch.")
    item.outcome = torch.tensor([OUTCOMES.index(result["kind"])])
    keep, fragments = plan_from_contract(item, result)
    labels = [tokenizer.encode(fragment, add_special_tokens=False) if fragment else [] for fragment in fragments]
    for fragment, ids in zip(fragments, labels):
        if tokenizer.decode(ids, clean_up_tokenization_spaces=False) != fragment or any(i in tokenizer.all_special_ids for i in ids):
            raise Unsupported("coverage", "An insertion fragment cannot round-trip through the tokenizer exactly.")
    lengths = [len(ids) for ids in labels]
    item.masked_ids, item.mask_positions, item.mask_owners = masked_context(item, keep, lengths, tokenizer, recipe)
    item.insert_labels = torch.tensor([token for ids in labels for token in ids], dtype=torch.long)
    # A clarification is not a negative rewrite target: no KEEP/length supervision is invented for it.
    if result["kind"] in ("proposal", "unchanged"):
        item.keep, item.lengths = torch.tensor(keep), torch.tensor(lengths)
    frame = result.get("obligations")
    nodes = frame["nodes"] if frame else []
    questions = result.get("questions", frame.get("unresolved", []) if frame else [])
    item.spans, node_ids, modalities, question_labels = [], [], [], []
    if frame is not None or questions:
        if frame is not None and frame["source"] != ref:
            raise ValueError("Obligation source mismatch.")
        item.roles = torch.zeros(len(item.units), len(ROLES), dtype=torch.long)
        for node in [*nodes, *[{**q, "role": "unresolved"} for q in questions]]:
            role = ROLES.index(node["role"])
            for evidence in node["evidence"]:
                start, end = unit_range(item, evidence)
                if (item.roles[start:end, role] != 0).any():
                    raise Unsupported("coverage", "Nested/overlapping evidence in the same BIO role needs a richer span head.")
                item.roles[start, role] = 1
                item.roles[start + 1:end, role] = 2
                item.spans.append((start, end, role))
                # Questions and nodes have separate ID namespaces in the shared contract.
                node_ids.append((node["role"] == "unresolved", node["id"]))
                modalities.append(MODALITIES.index(node["modality"]) if node["role"] == "action" else -1)
                question_labels.append(QUESTION_KINDS.index(row.get("questionKinds", {}).get(node["id"], "reference")) if node["role"] == "unresolved" else -1)
    if len(item.spans) > recipe.max_spans:
        raise Unsupported("length", "Annotated spans exceed the prototype candidate budget.")
    item.modalities, item.questions = torch.tensor(modalities, dtype=torch.long), torch.tensor(question_labels, dtype=torch.long)
    item.relations = torch.zeros(len(item.spans), len(item.spans), len(RELATIONS))
    edges = frame["relations"] if frame else []
    for a, source_id in enumerate(node_ids):
        for b, target_id in enumerate(node_ids):
            if a == b:
                continue
            if source_id == target_id:
                item.relations[a, b, RELATIONS.index("same-node")] = 1
            for edge in edges:
                if not source_id[0] and not target_id[0] and edge["from"] == source_id[1] and edge["to"] == target_id[1]:
                    item.relations[a, b, RELATIONS.index(edge["kind"])] = 1
    return item


def read_examples(file):
    rows = [json.loads(line) for line in Path(file).read_text().splitlines() if line.strip()]
    if not rows or len({row["id"] for row in rows}) != len(rows):
        raise ValueError("Dataset must be nonempty with unique example IDs.")
    groups, sources = {}, {}
    for row in rows:
        split = row["split"]
        if split not in ("train", "validation"):
            raise ValueError("Unknown dataset split.")
        for key, registry in ((row["group"], groups), (row["request"]["source"]["text"], sources)):
            if key in registry and registry[key] != split:
                raise ValueError("Dataset leaks a source or example group across splits.")
            registry[key] = split
    return rows
