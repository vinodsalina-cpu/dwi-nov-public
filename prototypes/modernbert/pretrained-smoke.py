"""One real pinned-base training step; reports mechanics and footprint, not rewrite quality."""
import argparse
import json
import resource
import time
import torch
from dwi_modernbert.data import read_examples, prepare_example
from dwi_modernbert.model import ModernBertSkill, Recipe

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--examples", required=True)
parser.add_argument("--local-files-only", action="store_true")
args = parser.parse_args()
torch.manual_seed(17)
torch.set_num_threads(2)
started = time.perf_counter()
model, tokenizer = ModernBertSkill.pretrained(Recipe(), local_files_only=args.local_files_only)
loaded = time.perf_counter()
rows = read_examples(args.examples)
items = [prepare_example(row, tokenizer, model.recipe) for row in rows]
item = items[next(i for i, row in enumerate(rows) if row["id"] == "copy")]
before = model.backbone.decoder.weight.detach()[0].clone()
optimizer = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=3e-4)
loss, losses = model.loss(item)
loss.backward()
torch.nn.utils.clip_grad_norm_([p for p in model.parameters() if p.requires_grad], 1.0, error_if_nonfinite=True)
optimizer.step()
assert torch.equal(before, model.backbone.decoder.weight.detach()[0])
assert any(p.grad is not None and p.grad.abs().sum() > 0 for n, p in model.named_parameters() if "lora_B" in n)
print(json.dumps({"base_model": model.base_model, "revision": model.base_revision,
    "examples_aligned": len(items), "trainable_parameters": sum(p.numel() for p in model.parameters() if p.requires_grad),
    "adapter_parameters": sum(p.numel() for n, p in model.named_parameters() if "lora_" in n),
    "source_tokens": item.ids.shape[-1], "insertion_slots": len(item.mask_positions),
    "load_seconds": loaded - started, "alignment_and_step_seconds": time.perf_counter() - loaded,
    "losses": {key: float(value.detach()) for key, value in losses.items()},
    "max_rss_kib": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
    "scope": "Linux CPU pinned-base mechanics; not a Latitude latency or quality benchmark"}, indent=2))
