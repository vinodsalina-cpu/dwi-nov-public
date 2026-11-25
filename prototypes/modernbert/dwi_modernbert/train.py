"""Supervised adapter/head training. Tiny mode checks mechanics; it is not a pretrained language model."""
import argparse
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import random
import torch
from tokenizers import Tokenizer, models, pre_tokenizers, decoders, processors
from transformers import PreTrainedTokenizerFast
from .data import read_examples, prepare_example
from .model import ModernBertSkill, Recipe
from .sequence import decode_edits


def fixture_tokenizer():
    specials = ["[PAD]", "[CLS]", "[SEP]", "[MASK]", "[UNK]"]
    vocab = {token: i for i, token in enumerate(specials + sorted(pre_tokenizers.ByteLevel.alphabet()))}
    raw = Tokenizer(models.BPE(vocab, [], unk_token="[UNK]"))
    raw.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    raw.decoder = decoders.ByteLevel()
    raw.post_processor = processors.TemplateProcessing(single="[CLS] $A [SEP]", special_tokens=[("[CLS]", 1), ("[SEP]", 2)])
    return PreTrainedTokenizerFast(tokenizer_object=raw, pad_token=specials[0], cls_token=specials[1],
        sep_token=specials[2], mask_token=specials[3], unk_token=specials[4])


@torch.no_grad()
def evaluate(model, examples):
    model.eval()
    totals, outcomes = {}, 0
    insertion = {"gold_nonzero": 0, "predicted_nonzero": 0, "located_nonzero": 0, "exact_nonzero_length": 0}
    deletion = {"examples": 0, "exact_plans": 0, "gold_units": 0, "predicted_units": 0, "correct_units": 0}
    generated = {"gold_slots": 0, "correct_tokens": 0, "examples": 0, "exact_fragments": 0}
    for item in examples:
        _, losses = model.loss(item)
        for key, value in losses.items():
            totals[key] = totals.get(key, 0.0) + float(value)
        output = model.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
        outcomes += int((output["context_gate"].argmax() == (item.outcome[0] == 2).long())
            if model.recipe.binary_gate else output["outcome"].argmax() == item.outcome[0])
        if item.lengths is not None:
            predicted, gold = output["length"].argmax(-1), item.lengths
            insertion["gold_nonzero"] += int((gold > 0).sum())
            insertion["predicted_nonzero"] += int((predicted > 0).sum())
            insertion["located_nonzero"] += int(((gold > 0) & (predicted > 0)).sum())
            insertion["exact_nonzero_length"] += int(((gold > 0) & (predicted == gold)).sum())
            deletes = decode_edits(output["edit"], model.edit_transitions) if model.recipe.rewrite_refinement else output["edit"].argmax(-1)
            deletion["examples"] += 1
            deletion["exact_plans"] += int(torch.equal(deletes, item.keep))
            deletion["gold_units"] += int(item.keep.sum())
            deletion["predicted_units"] += int(deletes.sum())
            deletion["correct_units"] += int(((deletes == 1) & (item.keep == 1)).sum())
        if item.mask_positions:
            context = model.insertion_context(output, item.keep.tolist(), item.mask_owners)
            tokens = model.insertion_logits(item.masked_ids, item.mask_positions, context).argmax(-1)
            generated["gold_slots"] += len(tokens)
            generated["correct_tokens"] += int((tokens == item.insert_labels).sum())
            generated["examples"] += 1
            generated["exact_fragments"] += int(torch.equal(tokens, item.insert_labels))
    return {"examples": len(examples), "loss": {key: value / len(examples) for key, value in totals.items()},
        "outcome_target": "missing-context-versus-edit-plan" if model.recipe.binary_gate else "three-way-outcome",
        "outcome_accuracy": outcomes / len(examples) if examples else None, "insertion": insertion,
        "deletion": deletion, "teacher_forced_generation": generated}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--examples", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--tiny", action="store_true")
    parser.add_argument("--initialize-from", help="Continue training a local adapter/head checkpoint with a fresh optimizer.")
    parser.add_argument("--legacy-objective", action="store_true", help="Comparison control: retain the original features and loss.")
    parser.add_argument("--structured-spans", action="store_true", help="Train and decode globally consistent BIO sequences.")
    parser.add_argument("--refine-rewrites", action="store_true", help="Train source-aware rewrite heads while freezing the learned interpretation path.")
    parser.add_argument("--refine-gates", action="store_true", help="Train ambiguity residuals and insertion lengths while freezing deletion and generation.")
    parser.add_argument("--refine-task-heads", action="store_true", help="Refit evidence, question types and deletion on fixed source features, insertion lengths and generation.")
    parser.add_argument("--evidence-only", action="store_true", help="With --refine-task-heads, update only evidence boundaries and keep repaired questions/deletion fixed.")
    parser.add_argument("--steps", type=int, default=100)
    parser.add_argument("--learning-rate", type=float, default=3e-4)
    parser.add_argument("--seed", type=int, default=17)
    parser.add_argument("--max-tokens", type=int, default=512)
    parser.add_argument("--max-insert-tokens", type=int, default=8)
    args = parser.parse_args()
    if args.steps < 1 or args.learning_rate <= 0:
        parser.error("Steps and learning rate must be positive.")
    if args.structured_spans and args.legacy_objective:
        parser.error("The legacy control cannot enable structured spans.")
    if args.refine_rewrites and (not args.initialize_from or args.legacy_objective):
        parser.error("Rewrite refinement requires an existing non-legacy checkpoint.")
    if args.refine_gates and (not args.initialize_from or args.legacy_objective or args.refine_rewrites):
        parser.error("Gate refinement requires a source-aware checkpoint and its own training phase.")
    if args.refine_task_heads and (not args.initialize_from or args.legacy_objective or args.refine_rewrites or args.refine_gates):
        parser.error("Task-head refinement requires its own warm-start training phase.")
    if args.evidence_only and not args.refine_task_heads:
        parser.error("--evidence-only requires --refine-task-heads.")
    if Path(args.output).exists():
        parser.error("Output already exists; use a new checkpoint directory.")
    random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.set_num_threads(2)
    recipe = Recipe(max_tokens=args.max_tokens, max_insert_tokens=args.max_insert_tokens,
        feature_version=1 if args.legacy_objective else 2, balanced_loss=not args.legacy_objective)
    initial_digest = None
    if args.initialize_from:
        if args.tiny:
            parser.error("--tiny and --initialize-from are mutually exclusive.")
        model, tokenizer = ModernBertSkill.load(args.initialize_from, local_files_only=True)
        if args.refine_rewrites and model.recipe.gate_refinement:
            parser.error("Resume rewrite training from its earlier phase checkpoint; gate refinement freezes that path.")
        if args.legacy_objective and (model.recipe.feature_version != 1 or model.recipe.balanced_loss):
            parser.error("The legacy control must start from a legacy checkpoint.")
        if (model.recipe.max_tokens, model.recipe.max_insert_tokens) != (args.max_tokens, args.max_insert_tokens):
            parser.error("Warm-start token and insertion budgets must match the checkpoint.")
        initial_digest = hashlib.sha256((Path(args.initialize_from) / "manifest.json").read_bytes()).hexdigest()
        if not args.legacy_objective:
            model.upgrade_source_features()
        recipe = model.recipe
    elif args.tiny:
        tokenizer = fixture_tokenizer()
        model = ModernBertSkill.tiny(len(tokenizer), recipe)
    else:
        model, tokenizer = ModernBertSkill.pretrained(recipe)
    if args.refine_rewrites:
        model.enable_rewrite_refinement()
        recipe = model.recipe
    if args.refine_gates:
        model.enable_gate_refinement()
        recipe = model.recipe
    rows = read_examples(args.examples)
    data = {split: [prepare_example(row, tokenizer, recipe) for row in rows if row["split"] == split]
        for split in ("train", "validation")}
    if not data["train"] or not data["validation"]:
        parser.error("Provide separate train and validation groups.")
    if args.structured_spans:
        model.enable_structured_spans(data["train"])
        recipe = model.recipe
    if args.refine_task_heads:
        model.refine_task_heads(evidence_only=args.evidence_only)
    elif recipe.gate_refinement:
        model.lock_rewrites()
    elif recipe.rewrite_refinement:
        model.lock_clarification()
    training_items = [item for item in data["train"] if item.keep is not None] if recipe.rewrite_refinement and not recipe.gate_refinement else data["train"]
    if not training_items:
        parser.error("The selected training phase has no supervised examples.")
    training = {"seed": args.seed, "optimizer": "AdamW", "learning_rate": args.learning_rate, "weight_decay": .01,
        "clarification_path_frozen": recipe.rewrite_refinement and not recipe.gate_refinement,
        "deletion_and_generation_frozen": recipe.gate_refinement and (not args.refine_task_heads or args.evidence_only),
        "generation_frozen": recipe.gate_refinement, "task_heads_refined": args.refine_task_heads, "evidence_only": args.evidence_only,
        "optimizer_examples": len(training_items),
        "gradient_clip_norm": 1.0, "initial_checkpoint_manifest_sha256": initial_digest}
    report = {"mode": "tiny-random-mechanics" if args.tiny else "pretrained-adapter-training", "training": training,
        "seed": args.seed, "steps": args.steps, "recipe": asdict(recipe),
        "parameters": {"total": sum(p.numel() for p in model.parameters()),
            "trainable": sum(p.numel() for p in model.parameters() if p.requires_grad),
            "adapter": sum(p.numel() for n, p in model.named_parameters() if "lora_" in n)},
        "before": {split: evaluate(model, items) for split, items in data.items()}}
    optimizer = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=args.learning_rate)
    order = list(range(len(training_items)))
    model.train()
    for step in range(args.steps):
        if step % len(order) == 0:
            random.shuffle(order)
        optimizer.zero_grad(set_to_none=True)
        loss, _ = model.loss(training_items[order[step % len(order)]])
        if not torch.isfinite(loss):
            raise RuntimeError("Non-finite training loss.")
        loss.backward()
        torch.nn.utils.clip_grad_norm_([p for p in model.parameters() if p.requires_grad], 1.0, error_if_nonfinite=True)
        optimizer.step()
        if step == 0 or (step + 1) % 50 == 0:
            print(json.dumps({"step": step + 1, "loss": float(loss.detach())}), flush=True)
    report["after"] = {split: evaluate(model, items) for split, items in data.items()}
    digest = hashlib.sha256(Path(args.examples).read_bytes()).hexdigest()
    model.save(args.output, tokenizer, dataset_digest=digest, steps=args.steps, training=training)
    # Reports are outside the immutable checkpoint inventory.
    Path(str(args.output) + ".report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report), flush=True)


if __name__ == "__main__":
    main()
