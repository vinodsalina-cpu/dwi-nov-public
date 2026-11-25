import copy
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
import itertools

import torch
from dwi_modernbert.data import Unsupported, prepare_source, prepare_example, read_examples, masked_context, plan_from_contract
from dwi_modernbert.decode import bio_spans, decode_plan, infer, compile_edits, protect_plan
from dwi_modernbert.model import ModernBertSkill, Recipe, ROLES, RELATIONS, balanced_cross_entropy
from dwi_modernbert.train import fixture_tokenizer
from dwi_modernbert.sequence import constrained, log_partition, decode_sequence, sequence_loss, decode_edits, edit_sequence_loss


def logits(labels, classes):
    return torch.nn.functional.one_hot(labels, classes).float() * 40 - 20


class PrototypeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.set_num_threads(2)
        cls.tokenizer = fixture_tokenizer()
        cls.recipe = Recipe(max_tokens=512, max_insert_tokens=8)
        cls.rows = read_examples(os.environ.get("DWI_EXAMPLES", "/tmp/dwi-modernbert-examples.jsonl"))

    def setUp(self):
        torch.manual_seed(17)
        self.model = ModernBertSkill.tiny(len(self.tokenizer), self.recipe)

    def item(self, name):
        return prepare_example(next(row for row in self.rows if row["id"] == name), self.tokenizer, self.recipe)

    def test_shared_adapter_and_frozen_tied_vocabulary(self):
        named = dict(self.model.named_parameters())
        adapter = [name for name in named if "lora_" in name]
        self.assertEqual(len(adapter), 8)  # 2 layers x 2 projections x A/B.
        self.assertTrue(all(".attn." in name and (".Wqkv." in name or ".Wo." in name) for name in adapter))
        self.assertIs(self.model.backbone.decoder.weight, self.model.backbone.model.get_input_embeddings().weight)
        self.assertFalse(self.model.backbone.decoder.weight.requires_grad)
        for name, p in named.items():
            if name.startswith("backbone.model."):
                self.assertEqual(p.requires_grad, "lora_" in name, name)
        self.assertTrue(all(p.requires_grad for p in self.model.backbone.head.parameters()))

    def test_balanced_loss_does_not_dilute_sparse_insertions_with_empty_gaps(self):
        scores = torch.tensor([[2., 0.], [2., 0.]], requires_grad=True)
        labels = torch.tensor([0, 1])
        expected = balanced_cross_entropy(scores, labels)
        repeated = torch.cat([scores[:1].expand(50, -1), scores[1:]])
        actual = balanced_cross_entropy(repeated, torch.tensor([0] * 50 + [1]))
        torch.testing.assert_close(actual, expected)
        actual.backward()
        self.assertGreater(float(scores.grad[1].abs().sum()), .5)
        self.assertTrue(torch.isfinite(balanced_cross_entropy(scores[:1], labels[:1])))

    def test_structured_bio_matches_exhaustive_paths_and_rejects_orphan_labels(self):
        emissions = torch.tensor([[[.5, 2., 4.]], [[0., .5, 2.]], [[2., 0., 1.]]], requires_grad=True)
        transitions = torch.tensor([[[1., 0., 0.], [0., -2., 1.], [0., -2., 1.]]], requires_grad=True)
        paths = [p for p in itertools.product(range(3), repeat=3) if p[0] != 2 and all(not (a == 0 and b == 2) for a, b in zip(p, p[1:]))]
        scores = torch.stack([sum(emissions[i, 0, tag] for i, tag in enumerate(p))
            + sum(transitions[0, a, b] for a, b in zip(p, p[1:])) for p in paths])
        torch.testing.assert_close(log_partition(emissions, transitions)[0], scores.logsumexp(0))
        self.assertEqual(decode_sequence(emissions, transitions)[:, 0].tolist(), list(paths[int(scores.argmax())]))
        loss = sequence_loss(emissions, torch.tensor([[1], [2], [0]]), transitions)
        loss.backward()
        self.assertTrue(torch.isfinite(emissions.grad).all())
        self.assertGreater(float(transitions.grad.abs().sum()), 0)
        with self.assertRaisesRegex(ValueError, "orphan"):
            sequence_loss(emissions, torch.tensor([[0], [2], [0]]), transitions)

    def test_structured_checkpoint_reloads_identical_boundary_predictions(self):
        item = self.item("clarify-target")
        self.model.enable_structured_spans([item])
        self.model.eval()
        output = self.model.plan(item.ids, item.pooling, item.coordinates)
        expected = decode_sequence(output["roles"], self.model.bio_transitions)
        with tempfile.TemporaryDirectory() as temp:
            checkpoint = Path(temp) / "checkpoint"
            self.model.save(checkpoint, self.tokenizer, dataset_digest="0" * 64, steps=0)
            loaded, _ = ModernBertSkill.load(checkpoint)
            loaded.eval()
            self.assertTrue(loaded.recipe.structured_spans)
            actual = loaded.plan(item.ids, item.pooling, item.coordinates)
            self.assertTrue(torch.equal(expected, decode_sequence(actual["roles"], loaded.bio_transitions)))

    def test_feature_upgrade_preserves_original_predictions_then_exposes_boundaries(self):
        item = self.item("unicode")
        self.model.eval()
        expected = self.model.plan(item.ids, item.pooling, item.coordinates)
        self.model.upgrade_source_features()
        upgraded = prepare_source(item.request, self.tokenizer, self.model.recipe)
        self.assertEqual(upgraded.coordinates.shape[-1], 12)
        for key, value in self.model.plan(upgraded.ids, upgraded.pooling, upgraded.coordinates).items():
            torch.testing.assert_close(value, expected[key], rtol=0, atol=0)
        for index, unit in enumerate(upgraded.units):
            self.assertEqual(float(upgraded.coordinates[index, 4]), float(unit.isspace()))
        self.assertGreater(float(upgraded.coordinates[:, 11].sum()), 0)
        with tempfile.TemporaryDirectory() as temp:
            checkpoint = Path(temp) / "checkpoint"
            self.model.save(checkpoint, self.tokenizer, dataset_digest="0" * 64, steps=0)
            loaded, _ = ModernBertSkill.load(checkpoint)
            self.assertEqual(loaded.recipe.feature_version, 2)
            self.assertTrue(loaded.recipe.balanced_loss)
            loaded.eval()
            for key, value in loaded.plan(upgraded.ids, upgraded.pooling, upgraded.coordinates).items():
                torch.testing.assert_close(value, expected[key], rtol=0, atol=0)

    def test_deletion_chain_matches_exhaustive_paths_and_has_gradients(self):
        emissions = torch.tensor([[2., 1.], [.5, 2.], [1., 1.5]], requires_grad=True)
        transitions = torch.tensor([[.5, -.3], [-.2, 1.]], requires_grad=True)
        paths = list(itertools.product(range(2), repeat=3))
        scores = torch.stack([sum(emissions[i, tag] for i, tag in enumerate(p))
            + sum(transitions[a, b] for a, b in zip(p, p[1:])) for p in paths])
        self.assertEqual(decode_edits(emissions, transitions).tolist(), list(paths[int(scores.argmax())]))
        labels = torch.tensor([0, 1, 1])
        loss = edit_sequence_loss(emissions, labels, transitions)
        torch.testing.assert_close(loss, (scores.logsumexp(0) - scores[paths.index(tuple(labels.tolist()))]) / 3)
        loss.backward()
        self.assertTrue(torch.isfinite(emissions.grad).all())
        self.assertGreater(float(transitions.grad.abs().sum()), 0)

    def test_rewrite_training_preserves_clarification_and_serializes_frozen_heads(self):
        question = self.item("clarify-target")
        self.model.enable_structured_spans([question])
        self.model.eval()
        before = self.model.plan(question.ids, question.pooling, question.coordinates)
        self.model.enable_rewrite_refinement()
        frozen = {name: p.detach().clone() for name, p in self.model.named_parameters() if not p.requires_grad}
        item = self.item("redundancy")
        optimizer = torch.optim.AdamW([p for p in self.model.parameters() if p.requires_grad], lr=.003)
        for _ in range(12):
            optimizer.zero_grad(set_to_none=True)
            loss, _ = self.model.loss(item)
            loss.backward()
            optimizer.step()
        for name, p in self.model.named_parameters():
            if name in frozen:
                self.assertTrue(torch.equal(p, frozen[name]), name)
        after = self.model.plan(question.ids, question.pooling, question.coordinates, question.unit_bytes)
        for key in ("units", "roles", "outcome"):
            torch.testing.assert_close(before[key], after[key], rtol=0, atol=0)
        expected = infer(self.model, self.tokenizer, question.request)
        with tempfile.TemporaryDirectory() as temp:
            checkpoint = Path(temp) / "checkpoint"
            self.model.save(checkpoint, self.tokenizer, dataset_digest="0" * 64, steps=12)
            loaded, tokenizer = ModernBertSkill.load(checkpoint)
            self.assertEqual(infer(loaded, tokenizer, question.request), expected)
            for name, value in self.model.state_dict().items():
                torch.testing.assert_close(loaded.state_dict()[name], value, rtol=0, atol=0)
            self.assertFalse(any(p.requires_grad for p in loaded.backbone.model.parameters()))

    def test_generation_retains_deleted_source_when_masked_scaffold_is_identical(self):
        self.model.enable_rewrite_refinement()
        a, b = self.item("v4-verb-0-0-false"), self.item("v4-verb-1-0-false")
        # The byte fixture has different replacement token counts; compare equal one-slot scaffolds.
        contexts = []
        for item in (a, b):
            output = self.model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
            context = self.model.insertion_context(output, item.keep.tolist(), [0])
            contexts.append(context)
        self.assertFalse(torch.allclose(*contexts))
        lengths = [0] * (len(a.units) + 1)
        lengths[0] = 1
        ids, positions, _ = masked_context(a, a.keep.tolist(), lengths, self.tokenizer, self.model.recipe)
        with torch.no_grad():
            self.model.generation_source.weight.copy_(torch.eye(32))
        first = self.model.insertion_logits(ids, positions, contexts[0])
        second = self.model.insertion_logits(ids, positions, contexts[1])
        self.assertFalse(torch.allclose(first, second))
        first.sum().backward()
        self.assertGreater(float(self.model.generation_source.weight.grad.abs().sum()), 0)
        self.assertIsNone(self.model.backbone.decoder.weight.grad)

    def test_gate_training_preserves_deletion_generation_and_other_roles(self):
        item, question = self.item("copy"), self.item("clarify-target")
        self.model.enable_structured_spans([question])
        self.model.enable_rewrite_refinement()
        self.model.eval()
        before = self.model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
        context = self.model.insertion_context(before, item.keep.tolist(), item.mask_owners)
        words = self.model.insertion_logits(item.masked_ids, item.mask_positions, context).detach()
        self.model.enable_gate_refinement()
        upgraded = self.model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
        for key in before:
            if key == "outcome":
                self.assertEqual(bool(upgraded[key].argmax() == 2), bool(before[key].argmax() == 2))
            else:
                torch.testing.assert_close(upgraded[key], before[key], rtol=0, atol=0)
        frozen = {name: p.detach().clone() for name, p in self.model.named_parameters() if not p.requires_grad}
        optimizer = torch.optim.AdamW([p for p in self.model.parameters() if p.requires_grad], lr=.003)
        for index in range(12):
            optimizer.zero_grad(set_to_none=True)
            loss, _ = self.model.loss((item, question)[index % 2])
            loss.backward()
            optimizer.step()
        for name, p in self.model.named_parameters():
            if name in frozen:
                self.assertTrue(torch.equal(p, frozen[name]), name)
        after = self.model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
        for key in ("units", "rewrite_units", "edit"):
            torch.testing.assert_close(after[key], before[key], rtol=0, atol=0)
        torch.testing.assert_close(after["roles"][:, :-1], before["roles"][:, :-1], rtol=0, atol=0)
        context = self.model.insertion_context(after, item.keep.tolist(), item.mask_owners)
        torch.testing.assert_close(self.model.insertion_logits(item.masked_ids, item.mask_positions, context), words, rtol=0, atol=0)
        with tempfile.TemporaryDirectory() as temp:
            checkpoint = Path(temp) / "checkpoint"
            self.model.save(checkpoint, self.tokenizer, dataset_digest="0" * 64, steps=12)
            loaded, tokenizer = ModernBertSkill.load(checkpoint)
            self.assertTrue(loaded.recipe.gate_refinement)
            self.assertEqual(infer(loaded, tokenizer, question.request), infer(self.model, self.tokenizer, question.request))
            for name, value in self.model.state_dict().items():
                torch.testing.assert_close(loaded.state_dict()[name], value, rtol=0, atol=0)

    def test_task_head_refinement_preserves_features_insertion_and_generation(self):
        with self.assertRaisesRegex(ValueError, "binary-gate"):
            self.model.refine_task_heads()
        item, question = self.item("copy"), self.item("clarify-target")
        self.model.enable_structured_spans([question])
        self.model.enable_rewrite_refinement()
        self.model.enable_gate_refinement()
        self.model.refine_task_heads()
        self.model.eval()
        before = self.model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
        context = self.model.insertion_context(before, item.keep.tolist(), item.mask_owners)
        words = self.model.insertion_logits(item.masked_ids, item.mask_positions, context).detach()
        initial = {name: p.detach().clone() for name, p in self.model.named_parameters()}
        for name, p in self.model.named_parameters():
            expected = name.startswith(("gate_evidence.", "question.", "edit.")) or name == "edit_transitions"
            self.assertEqual(p.requires_grad, expected, name)
        optimizer = torch.optim.AdamW([p for p in self.model.parameters() if p.requires_grad], lr=.003)
        for index in range(12):
            optimizer.zero_grad(set_to_none=True)
            loss, _ = self.model.loss((item, question)[index % 2])
            loss.backward()
            optimizer.step()
        changed = []
        for name, p in self.model.named_parameters():
            if not p.requires_grad:
                self.assertTrue(torch.equal(p, initial[name]), name)
            elif not torch.equal(p, initial[name]):
                changed.append(name)
        for prefix in ("gate_evidence.", "question.", "edit.", "edit_transitions"):
            self.assertTrue(any(name.startswith(prefix) for name in changed), prefix)
        after = self.model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
        for key in ("units", "rewrite_units", "length"):
            torch.testing.assert_close(after[key], before[key], rtol=0, atol=0)
        torch.testing.assert_close(after["roles"][:, :-1], before["roles"][:, :-1], rtol=0, atol=0)
        context = self.model.insertion_context(after, item.keep.tolist(), item.mask_owners)
        torch.testing.assert_close(self.model.insertion_logits(item.masked_ids, item.mask_positions, context), words, rtol=0, atol=0)
        self.model.refine_task_heads(evidence_only=True)
        repaired = {name: p.detach().clone() for name, p in self.model.named_parameters()}
        for name, p in self.model.named_parameters():
            self.assertEqual(p.requires_grad, name.startswith("gate_evidence."), name)
        optimizer = torch.optim.AdamW([p for p in self.model.parameters() if p.requires_grad], lr=.003)
        for _ in range(4):
            optimizer.zero_grad(set_to_none=True)
            loss, _ = self.model.loss(question)
            loss.backward()
            optimizer.step()
        for name, p in self.model.named_parameters():
            if not p.requires_grad:
                self.assertTrue(torch.equal(p, repaired[name]), name)
        with tempfile.TemporaryDirectory() as temp:
            checkpoint = Path(temp) / "checkpoint"
            self.model.save(checkpoint, self.tokenizer, dataset_digest="0" * 64, steps=12)
            loaded, tokenizer = ModernBertSkill.load(checkpoint)
            for name, value in self.model.state_dict().items():
                torch.testing.assert_close(loaded.state_dict()[name], value, rtol=0, atol=0)
            for source in (item, question):
                self.assertEqual(infer(loaded, tokenizer, source.request), infer(self.model, self.tokenizer, source.request))

    def test_refined_gate_still_requires_evidence_and_respects_predicted_ambiguity(self):
        item = self.item("clarify-target")
        self.model.enable_structured_spans([item])
        self.model.enable_rewrite_refinement()
        self.model.enable_gate_refinement()
        output = self.model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
        output["roles"] = logits(item.roles, 3)
        output["outcome"] = logits(torch.tensor(0), 3)  # Proposal cannot override unresolved evidence.
        result = decode_plan(self.model, self.tokenizer, item, output)
        self.assertEqual(result["kind"], "needs-context")
        self.assertTrue(result["questions"][0]["evidence"])
        output["roles"] = logits(torch.zeros_like(item.roles), 3)
        output["outcome"] = logits(torch.tensor(2), 3)
        with self.assertRaisesRegex(Unsupported, "without a source-backed question"):
            decode_plan(self.model, self.tokenizer, item, output)

    def test_selected_projection_and_same_core_both_passes(self):
        item = self.item("copy")
        calls, projected = [], []
        a = self.model.backbone.model.register_forward_hook(lambda *_: calls.append(True))
        b = self.model.backbone.decoder.register_forward_pre_hook(lambda _module, args: projected.append(args[0].shape))
        self.model.plan(item.ids, item.pooling, item.coordinates)
        output = self.model.insertion_logits(item.masked_ids, item.mask_positions)
        self.assertEqual(output.shape, (len(item.mask_positions), len(self.tokenizer)))
        self.assertEqual(projected, [torch.Size([len(item.mask_positions), 32])])
        self.model.insertion_logits(item.ids, [])
        self.assertEqual(len(calls), 2)
        a.remove(); b.remove()

    def test_backward_updates_all_tasks_but_not_frozen_core(self):
        items = [self.item(name) for name in ("copy", "permission", "clarify-target")]
        frozen = {name: p.detach().clone() for name, p in self.model.named_parameters() if not p.requires_grad}
        before = sum(float(self.model.loss(item)[0].detach()) for item in items)
        optimizer = torch.optim.AdamW([p for p in self.model.parameters() if p.requires_grad], lr=.004)
        gradients = set()
        for step in range(30):
            optimizer.zero_grad(set_to_none=True)
            loss, losses = self.model.loss(items[step % len(items)])
            self.assertTrue(torch.isfinite(loss))
            loss.backward()
            for name, p in self.model.named_parameters():
                if p.grad is not None:
                    self.assertTrue(torch.isfinite(p.grad).all(), name)
                    if p.grad.abs().sum() > 0:
                        gradients.add(name)
            torch.nn.utils.clip_grad_norm_(self.model.parameters(), 1.0)
            optimizer.step()
        after = sum(float(self.model.loss(item)[0].detach()) for item in items)
        self.assertLess(after, before * .8)
        for prefix in ("roles", "edit", "insert_length", "outcome", "modality", "question", "relation", "span_role", "unit_projection", "backbone.head", "backbone.decoder.bias"):
            self.assertTrue(any(name.startswith(prefix) for name in gradients), prefix)
        self.assertTrue(any("lora_A" in name for name in gradients))
        self.assertTrue(any("lora_B" in name for name in gradients))
        for name, p in self.model.named_parameters():
            if name in frozen:
                self.assertTrue(torch.equal(p, frozen[name]), name)

    def test_gold_heads_decode_all_contract_examples(self):
        self.model.enable_structured_spans([prepare_example(row, self.tokenizer, self.recipe) for row in self.rows if row["split"] == "train"])
        outputs = []
        for row in self.rows:
            item = prepare_example(row, self.tokenizer, self.recipe)
            output = {"units": torch.zeros(len(item.units), 32), "roles": logits(item.roles, 3),
                "outcome": logits(item.outcome, 3)[0],
                "edit": logits(item.keep if item.keep is not None else torch.zeros(len(item.units), dtype=torch.long), 2),
                "length": logits(item.lengths if item.lengths is not None else torch.zeros(len(item.units) + 1, dtype=torch.long), 9)}
            spans = bio_spans(item.roles, self.recipe.max_spans)
            order = [item.spans.index(span) for span in spans]
            heads = {"relation": item.relations[order][:, order] * 40 - 20,
                "modality": logits(item.modalities[order].clamp_min(0), 4),
                "question": logits(item.questions[order].clamp_min(0), 5)}
            result = decode_plan(self.model, self.tokenizer, item, output, span_output=heads,
                insertion_output=logits(item.insert_labels, len(self.tokenizer)))
            self.assertEqual(result["kind"], row["result"]["kind"], row["id"])
            self.assertEqual(result["source"], row["result"]["source"])
            self.assertNotIn("approved", result)
            # Compare semantic annotations independently of generated node IDs/order.
            def semantic(frame):
                nodes = {node["id"]: (node["role"], node.get("modality"), tuple(sorted((r["start"], r["end"]) for r in node["evidence"]))) for node in frame["nodes"]}
                return sorted(nodes.values()), sorted((r["kind"], nodes[r["from"]], nodes[r["to"]]) for r in frame["relations"])
            self.assertEqual(semantic(result["obligations"]), semantic(row["result"]["obligations"]), row["id"])
            outputs.append({**row, "result": result})
        Path(os.environ.get("DWI_DECODED", "/tmp/dwi-modernbert-decoded.jsonl")).write_text("".join(json.dumps(row) + "\n" for row in outputs))

    def test_unicode_whitespace_and_literal_mask_alignment(self):
        item = self.item("unicode")
        self.assertEqual(item.units[0], "😀")
        self.assertIn("e\u0301", item.units)
        self.assertIn("\r\n", item.units)
        self.assertTrue(torch.allclose(item.pooling.sum(1), torch.ones(len(item.units))))
        masked = self.item("mask-literal")
        # Source [MASK] survives but is never selected as a generated slot.
        self.assertEqual(int((masked.masked_ids == self.tokenizer.mask_token_id).sum()), len(masked.mask_positions) + 1)

    def test_real_mask_lstrip_semantics_preserve_inserted_occurrence_identity(self):
        from tokenizers import AddedToken
        tokenizer = fixture_tokenizer()
        tokenizer.add_special_tokens({"mask_token": AddedToken("[MASK]", lstrip=True, normalized=False, special=True)})
        for name in ("unicode", "many-words", "mask-literal"):
            row = next(row for row in self.rows if row["id"] == name)
            item = prepare_example(row, tokenizer, self.recipe)
            self.assertEqual(len(item.mask_positions), len(item.insert_labels))
            self.assertEqual(len(set(item.mask_positions)), len(item.mask_positions))

    def test_overlap_discontinuous_and_directional_labels(self):
        item = self.item("discontinuous")
        action = [i for i, span in enumerate(item.spans) if span[2] == ROLES.index("action")]
        self.assertEqual(len(action), 2)
        self.assertEqual(float(item.relations[action[0], action[1], RELATIONS.index("same-node")]), 1)
        target = next(i for i, span in enumerate(item.spans) if span[2] == ROLES.index("target"))
        literal = next(i for i, span in enumerate(item.spans) if span[2] == ROLES.index("literal"))
        self.assertEqual(item.spans[target][:2], item.spans[literal][:2])
        self.assertEqual(float(item.relations[action[0], target, RELATIONS.index("target")]), 1)
        self.assertEqual(float(item.relations[target, action[0], RELATIONS.index("target")]), 0)

    def test_no_truncation_and_bounded_candidate_allocations(self):
        item = self.item("copy")
        with self.assertRaises(Unsupported) as raised:
            prepare_source(item.request, self.tokenizer, Recipe(max_tokens=8))
        self.assertEqual(raised.exception.reason, "length")
        with self.assertRaises(Unsupported):
            prepare_source(item.request, self.tokenizer, Recipe(max_units=4))
        with self.assertRaises(Unsupported):
            masked_context(item, [0] * len(item.units), [8] * (len(item.units) + 1), self.tokenizer, Recipe(max_tokens=32))
        with self.assertRaises(Unsupported):
            bio_spans(torch.ones(10, len(ROLES), dtype=torch.long), 4)

    def test_protected_plan_rejects_deletion_or_internal_insertion(self):
        item = self.item("copy")
        literal = item.request["source"]["protectedLiterals"][0]["range"]
        start = item.boundary_ids.index(literal["start"])
        keep, lengths = [0] * len(item.units), [0] * (len(item.units) + 1)
        keep[start] = 1
        with self.assertRaises(Unsupported): protect_plan(item, keep, lengths)
        keep[start] = 0; lengths[start + 1] = 1
        with self.assertRaises(Unsupported): protect_plan(item, keep, lengths)
        lengths[start + 1] = 0; lengths[start] = 1
        protect_plan(item, keep, lengths)

    def test_clarification_does_not_train_keep_and_unsupported_copy_is_explicit(self):
        self.assertIsNone(self.item("clarify-target").keep)
        row = copy.deepcopy(next(row for row in self.rows if row["id"] == "copy"))
        row["result"]["edits"][0] = {"id": "move", "kind": "insert", "at": "b0",
            "content": [{"kind": "copy", "range": row["request"]["source"]["protectedLiterals"][0]["range"]}]}
        with self.assertRaises(Unsupported): prepare_example(row, self.tokenizer, self.recipe)

    def test_question_and_obligation_ids_have_separate_namespaces(self):
        row = copy.deepcopy(next(row for row in self.rows if row["id"] == "clarify-target"))
        row["result"]["questions"][0]["id"] = "t"
        row["result"]["obligations"]["unresolved"][0]["id"] = "t"
        row["questionKinds"] = {"t": "target"}
        item = prepare_example(row, self.tokenizer, self.recipe)
        self.assertEqual(float(item.relations[:, :, -1].sum()), 0)
        question = next(i for i, span in enumerate(item.spans) if span[2] == ROLES.index("unresolved"))
        self.assertEqual(float(item.relations[:, question].sum()), 0)

    def test_save_reload_and_merge_preserve_outputs(self):
        item = self.item("copy")
        loss, _ = self.model.loss(item); loss.backward()
        optimizer = torch.optim.SGD([p for p in self.model.parameters() if p.requires_grad], lr=.01); optimizer.step()
        self.model.eval()
        with tempfile.TemporaryDirectory() as temp:
            checkpoint = Path(temp) / "checkpoint"
            self.model.save(checkpoint, self.tokenizer, dataset_digest="0" * 64, steps=1)
            loaded, tokenizer = ModernBertSkill.load(checkpoint)
            loaded.eval()
            expected = self.model.plan(item.ids, item.pooling, item.coordinates)
            actual = loaded.plan(item.ids, item.pooling, item.coordinates)
            for key in expected: torch.testing.assert_close(actual[key], expected[key], rtol=0, atol=0)
            torch.testing.assert_close(loaded.insertion_logits(item.masked_ids, item.mask_positions), self.model.insertion_logits(item.masked_ids, item.mask_positions), rtol=0, atol=0)
            self.assertEqual(tokenizer.decode(item.ids[0]), self.tokenizer.decode(item.ids[0]))
            loaded.merge_adapter()
            for key, value in loaded.plan(item.ids, item.pooling, item.coordinates).items():
                torch.testing.assert_close(value, expected[key], rtol=2e-5, atol=2e-6)

    def test_checkpoint_tamper_missing_inventory_and_wrong_base_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            checkpoint = Path(temp) / "checkpoint"
            self.model.save(checkpoint, self.tokenizer, dataset_digest="0" * 64, steps=0)
            manifest = json.loads((checkpoint / "manifest.json").read_text())
            broken = copy.deepcopy(manifest); broken["files"].pop("heads.safetensors")
            (checkpoint / "manifest.json").write_text(json.dumps(broken))
            with self.assertRaisesRegex(ValueError, "inventory"): ModernBertSkill.load(checkpoint)
            broken = copy.deepcopy(manifest); broken["base_model"] = "another-core"
            (checkpoint / "manifest.json").write_text(json.dumps(broken))
            with self.assertRaisesRegex(ValueError, "different base"): ModernBertSkill.load(checkpoint)
            (checkpoint / "manifest.json").write_text(json.dumps(manifest))
            with (checkpoint / "heads.safetensors").open("ab") as file: file.write(b"broken")
            with self.assertRaisesRegex(ValueError, "digest"): ModernBertSkill.load(checkpoint)

    def test_incomplete_clarification_and_special_token_insertions_fail_explicitly(self):
        item = self.item("redundancy")
        output = {"units": torch.zeros(len(item.units), 32), "roles": logits(torch.zeros_like(item.roles), 3),
            "outcome": logits(torch.tensor(2), 3), "edit": logits(item.keep, 2), "length": logits(item.lengths, 9)}
        with self.assertRaisesRegex(Unsupported, "without a source-backed question"):
            decode_plan(self.model, self.tokenizer, item, output)
        output["outcome"] = logits(torch.tensor(0), 3)
        lengths = torch.zeros(len(item.units) + 1, dtype=torch.long); lengths[0] = 1
        output["length"] = logits(lengths, 9)
        with self.assertRaisesRegex(Unsupported, "invalid fragment"):
            decode_plan(self.model, self.tokenizer, item, output,
                insertion_output=logits(torch.tensor([self.tokenizer.mask_token_id]), len(self.tokenizer)))

    def test_dataset_group_and_source_leakage_rejected(self):
        for key in ("group", "source"):
            rows = copy.deepcopy(self.rows)
            other = next(row for row in rows if row["split"] == "validation")
            if key == "group": other["group"] = rows[0]["group"]
            else: other["request"]["source"]["text"] = rows[0]["request"]["source"]["text"]
            with tempfile.TemporaryDirectory() as temp:
                file = Path(temp) / "rows.jsonl"; file.write_text("\n".join(json.dumps(row) for row in rows))
                with self.assertRaisesRegex(ValueError, "leaks"): read_examples(file)


if __name__ == "__main__":
    unittest.main(verbosity=2)
