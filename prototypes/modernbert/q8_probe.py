"""Export v13 backbone weights and assess their rounding error in the reference engine.

Requires gguf==0.19.0 in addition to the prototype requirements. Use the exact
directory produced by export_candle.py. Keep its FP32 task heads and tokenizer.
"""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import gguf
import torch
from safetensors import safe_open

from dwi_modernbert.decode import infer
from dwi_modernbert.model import ModernBertSkill


def export(source, output):
    if output.exists():
        raise FileExistsError(output)
    with TemporaryDirectory(dir=output.parent) as stage:
        temp = Path(stage) / output.name
        writer = gguf.GGUFWriter(temp, "dwi-modernbert-v13", use_temp_file=True)
        with safe_open(source / "backbone.safetensors", framework="numpy") as weights:
            for name in weights.keys():
                value = weights.get_tensor(name)
                if value.dtype != "float32":
                    raise ValueError(f"Unexpected dtype for {name}")
                if value.ndim == 2 and name.startswith("model."):
                    qtype = gguf.GGMLQuantizationType.Q8_0
                    writer.add_tensor(name, gguf.quantize(value, qtype), raw_dtype=qtype)
                else:
                    writer.add_tensor(name, value)
        writer.write_header_to_file()
        writer.write_kv_data_to_file()
        writer.write_tensors_to_file()
        writer.close()
        temp.rename(output)


def evaluate(args):
    skill, tokenizer = ModernBertSkill.load(args.checkpoint, base_directory=args.base)
    skill.eval()
    rows = [json.loads(line) for line in args.examples.read_text().splitlines()]
    # Replay the same masked inputs and FP32 source contexts, so a change in
    # the edit plan cannot silently change which vocabulary rows we compare.
    probes = []
    original = skill.insertion_logits

    def capture(ids, positions, context):
        logits = original(ids, positions, context)
        probes.append((ids, positions, context, logits))
        return logits

    skill.insertion_logits = capture
    for row in rows:
        if row["split"] == "validation":
            infer(skill, tokenizer, row["request"])
    del skill.insertion_logits
    skill.merge_adapter()
    weights = dict(skill.backbone.named_parameters())
    reader = gguf.GGUFReader(args.file)
    if {t.name for t in reader.tensors} != weights.keys():
        raise ValueError("Unexpected backbone weight inventory")
    for tensor in reader.tensors:
        value = gguf.dequantize(tensor.data, tensor.tensor_type)
        weights[tensor.name].copy_(torch.from_numpy(value.copy()))
    del reader, value
    slots = equal = elements = 0
    squared_error = worst_error = 0.
    for ids, positions, context, ref in probes:
        candidate = skill.insertion_logits(ids, positions, context)
        error = (candidate - ref).double()
        slots += len(positions)
        equal += int((candidate.argmax(-1) == ref.argmax(-1)).sum())
        elements += error.numel()
        squared_error += float(error.square().sum())
        worst_error = max(worst_error, float(error.abs().max()))
    print(json.dumps(dict(validation_slots=slots, matching_tokens=equal, logit_max_error=worst_error,
                          logit_rmse=(squared_error / elements)**0.5 if elements else None)), flush=True)
    reference = {}
    for path in args.reference:
        for line in path.read_text().splitlines():
            row = json.loads(line)
            if row["id"] in reference:
                raise ValueError("Duplicate reference")
            reference[row["id"]] = row
    if not rows or len(rows) != len(reference) or {r["id"] for r in rows} != reference.keys():
        raise ValueError("Reference and examples must match")
    summary = {}
    for row in rows:
        counts = summary.setdefault(row["split"], dict(total=0, exact=0, differences=[]))
        counts["total"] += 1
        different = []
        for mode in ("rewrite", "mapping"):
            result = infer(skill, tokenizer, row["request"], parse_only=mode == "mapping")
            if result != reference[row["id"]][mode]:
                before = reference[row["id"]][mode]
                fields = sorted(k for k in result.keys() | before.keys() if result.get(k) != before.get(k))
                different.append([mode, fields])
                if row["split"] == "validation":
                    print(json.dumps(dict(id=row["id"], mode=mode, original=before["kind"],
                                          candidate=result["kind"], changes={k: [before.get(k), result.get(k)]
                                          for k in fields if k != "obligations"})), flush=True)
        if different:
            counts["differences"].append([row["id"], different])
        else:
            counts["exact"] += 1
    print(json.dumps(summary))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    build = sub.add_parser("export")
    build.add_argument("source", type=Path)
    build.add_argument("file", type=Path)
    check = sub.add_parser("evaluate")
    for name in ("file", "base", "checkpoint", "examples"):
        check.add_argument(name, type=Path)
    check.add_argument("reference", type=Path, nargs="+")
    args = parser.parse_args()
    if args.action == "export":
        export(args.source, args.file)
    else:
        with torch.inference_mode():
            evaluate(args)
