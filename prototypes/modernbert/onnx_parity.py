"""Export and compare the v13 tensor graphs using the existing Python decoder."""
import argparse
import base64
import json
from pathlib import Path
import subprocess
from time import perf_counter

import torch
from torch import nn
from transformers import AutoTokenizer

from dwi_modernbert.data import Unsupported, prepare_source
from dwi_modernbert.decode import decode_plan, envelope, infer
from dwi_modernbert.model import ModernBertSkill, Recipe


PLAN_OUTPUTS = ("units", "rewrite_units", "roles", "edit", "length", "outcome", "context_gate")
SPAN_OUTPUTS = ("relation", "modality", "question")


class Encoder(nn.Module):
    def __init__(self, skill):
        super().__init__()
        self.skill = skill

    def forward(self, input_ids, positions, source_context):
        hidden = self.skill.encode(input_ids)[0]
        selected = hidden.index_select(0, positions)
        return hidden, self.skill.project_insertions(selected, source_context)


class PlanningHeads(nn.Module):
    def __init__(self, skill):
        super().__init__()
        self.skill = skill

    def forward(self, hidden, pooling, coordinates, unit_bytes):
        result = self.skill.plan_hidden(hidden, pooling, coordinates, unit_bytes)
        return tuple(result[name] for name in PLAN_OUTPUTS)


class SpanHeads(nn.Module):
    def __init__(self, skill):
        super().__init__()
        self.skill = skill

    def forward(self, means, role_ids):
        result = self.skill.score_span_features(means + self.skill.span_role(role_ids))
        return tuple(result[name] for name in SPAN_OUTPUTS)


def export_graph(wrapper, args, file, inputs, outputs, axes):
    torch.onnx.export(wrapper.eval(), args, file, input_names=inputs, output_names=outputs,
                      dynamic_axes=axes, opset_version=18, do_constant_folding=False, dynamo=False)
    print(f"Exported {file.name}", flush=True)


def load_checkpoint(args):
    return ModernBertSkill.load(args.checkpoint, local_files_only=True, base_directory=args.base)


def export(args):
    skill, tokenizer = load_checkpoint(args)
    skill.eval()
    if not (skill.recipe.rewrite_refinement and skill.recipe.structured_spans and skill.recipe.binary_gate):
        raise ValueError("The export requires the v13 checkpoint architecture.")
    rows = read_rows(args.examples)
    item = prepare_source(rows[0]["request"], tokenizer, skill.recipe)
    width = skill.backbone.config.hidden_size
    args.graphs.mkdir(parents=True, exist_ok=False)
    with torch.no_grad():
        export_graph(Encoder(skill), (item.ids, torch.tensor([1, 2]), torch.zeros(2, width)),
                     args.graphs / "encoder.onnx", ["input_ids", "positions", "source_context"],
                     ["hidden", "insertion_logits"], {
                         "input_ids": {1: "tokens"}, "hidden": {0: "tokens"}, "positions": {0: "positions"},
                         "source_context": {0: "positions"}, "insertion_logits": {0: "positions"},
                     })
        hidden = skill.encode(item.ids)[0]
        export_graph(PlanningHeads(skill), (hidden, item.pooling, item.coordinates, item.unit_bytes),
                     args.graphs / "plan.onnx", ["hidden", "pooling", "coordinates", "unit_bytes"],
                     list(PLAN_OUTPUTS), {
                         "hidden": {0: "tokens"}, "pooling": {0: "units", 1: "tokens"},
                         "coordinates": {0: "units"}, "unit_bytes": {0: "units", 1: "unit_bytes_width"},
                         "units": {0: "units"}, "rewrite_units": {0: "units"}, "roles": {0: "units"},
                         "edit": {0: "units"}, "length": {0: "gaps"},
                     })
        export_graph(SpanHeads(skill), (torch.zeros(2, width), torch.tensor([0, 1])),
                     args.graphs / "spans.onnx", ["means", "role_ids"], list(SPAN_OUTPUTS), {
                         "means": {0: "spans"}, "role_ids": {0: "spans"}, "relation": {0: "spans", 1: "spans"},
                         "modality": {0: "spans"}, "question": {0: "spans"},
                     })
    manifest = json.loads((args.checkpoint / "manifest.json").read_text())
    (args.graphs / "decoder.json").write_text(json.dumps({
        "recipe": manifest["recipe"], "width": width, "base_revision": manifest["base_revision"],
        "bio_transitions": skill.bio_transitions.tolist(), "edit_transitions": skill.edit_transitions.tolist(),
    }) + "\n")


class OnnxSkill:
    """Use ONNX for learned operations while retaining the existing decoder for parity."""
    insertion_context = ModernBertSkill.insertion_context

    def __init__(self, graphs, run_graph):
        self.run_graph = run_graph
        config = json.loads((graphs / "decoder.json").read_text())
        self.recipe = Recipe(**config["recipe"])
        self.width = config["width"]
        self.bio_transitions = torch.tensor(config["bio_transitions"])
        self.edit_transitions = torch.tensor(config["edit_transitions"])
    def run(self, graph, names, **feeds):
        outputs = self.run_graph(graph, names, {name: tensor.numpy() for name, tensor in feeds.items()})
        return {name: torch.from_numpy(value) for name, value in outputs.items()}

    def plan(self, ids, pooling, coordinates, unit_bytes):
        hidden = self.run("encoder", ["hidden"], input_ids=ids, positions=torch.empty(0, dtype=torch.long),
                          source_context=torch.empty(0, self.width))["hidden"]
        return self.run("plan", PLAN_OUTPUTS, hidden=hidden, pooling=pooling,
                        coordinates=coordinates, unit_bytes=unit_bytes)

    def span_heads(self, units, spans):
        means = torch.stack([units[start:end].mean(0) for start, end, _ in spans]) if spans else units.new_empty((0, self.width))
        return self.run("spans", SPAN_OUTPUTS, means=means,
                        role_ids=torch.tensor([role for _, _, role in spans], dtype=torch.long))

    def insertion_logits(self, ids, positions, source_context):
        return self.run("encoder", ["insertion_logits"], input_ids=ids, positions=torch.tensor(positions),
                        source_context=source_context)["insertion_logits"]


def python_runtime(graphs):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    sessions = {
        name: ort.InferenceSession(str(graphs / f"{name}.onnx"), options, providers=["CPUExecutionProvider"])
        for name in ("encoder", "plan", "spans")
    }

    def run(graph, names, feeds):
        return dict(zip(names, sessions[graph].run(list(names), feeds)))

    return run


class NodeRuntime:
    def __init__(self, graphs):
        worker = Path(__file__).with_name("onnx_node_probe.cjs")
        self.child = subprocess.Popen(["node", str(worker), str(graphs)], stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, text=True, encoding="utf-8")

    def receive(self):
        line = self.child.stdout.readline()
        if not line:
            raise RuntimeError("The Node ONNX probe exited before returning a response.")
        return json.loads(line)

    def run(self, graph, names, feeds):
        import numpy as np

        request = {"graph": graph, "names": names, "feeds": {
            name: {"type": str(tensor.dtype), "dims": tensor.shape,
                   "bytes": base64.b64encode(tensor.tobytes()).decode("ascii")}
            for name, tensor in feeds.items()
        }}
        self.child.stdin.write(json.dumps(request) + "\n")
        self.child.stdin.flush()
        return {name: np.frombuffer(base64.b64decode(value["bytes"]), dtype=value["type"]).copy().reshape(value["dims"])
                for name, value in self.receive().items()}

    def close(self):
        self.child.stdin.close()
        try:
            self.child.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.child.kill()
            self.child.wait()
        finally:
            self.child.stdout.close()
        if self.child.returncode:
            raise RuntimeError(f"The Node ONNX probe exited with status {self.child.returncode}.")


def infer_onnx(skill, tokenizer, request, *, parse_only):
    try:
        item = prepare_source(request, tokenizer, skill.recipe)
        return decode_plan(skill, tokenizer, item, skill.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes),
                           parse_only=parse_only)
    except Unsupported as error:
        return {**envelope(request), "kind": "unsupported", "reason": error.reason, "message": str(error)}


def read_rows(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def compare(args):
    baseline = read_rows(args.baseline)
    candidate = read_rows(args.output)
    if not baseline or [r["id"] for r in baseline] != [r["id"] for r in candidate]:
        raise ValueError("Baseline and candidate must contain the same nonempty fixture inventory.")
    differences = [
        {"id": before["id"], "fields": [mode for mode in ("rewrite", "mapping") if before[mode] != after[mode]]}
        for before, after in zip(baseline, candidate)
        if before["rewrite"] != after["rewrite"] or before["mapping"] != after["mapping"]
    ]
    print(json.dumps({"examples": len(baseline), "exact": len(baseline) - len(differences), "differences": differences}))
    return int(bool(differences))


def measure(args):
    started = perf_counter()
    if args.mode == "torch":
        skill, tokenizer = load_checkpoint(args)
        measure_fixtures(args, skill, tokenizer, infer, started)
    else:
        tokenizer = AutoTokenizer.from_pretrained(args.checkpoint / "tokenizer", local_files_only=True)
        if args.mode == "node":
            runtime = NodeRuntime(args.graphs)
            try:
                if runtime.receive() != {"ready": True}:
                    raise RuntimeError("The Node ONNX probe did not initialize.")
                measure_fixtures(args, OnnxSkill(args.graphs, runtime.run), tokenizer, infer_onnx, started)
            finally:
                runtime.close()
        else:
            measure_fixtures(args, OnnxSkill(args.graphs, python_runtime(args.graphs)), tokenizer, infer_onnx, started)


def measure_fixtures(args, skill, tokenizer, predict, started):
    load_seconds = perf_counter() - started
    seen = 0
    with args.output.open("x") as output:
        for row in read_rows(args.examples):
            if args.split and row["split"] != args.split:
                continue
            request = row["request"]
            with torch.inference_mode():
                rewrite = predict(skill, tokenizer, request, parse_only=False)
                mapping = predict(skill, tokenizer, request, parse_only=True)
            output.write(json.dumps({"id": row["id"], "rewrite": rewrite, "mapping": mapping}) + "\n")
            seen += 1
    if not seen:
        raise ValueError("No fixtures selected.")
    print(json.dumps({"mode": args.mode, "examples": seen, "load_seconds": load_seconds,
                      "elapsed_seconds": perf_counter() - started}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["export", "torch", "onnx", "node", "compare"])
    for name in ("checkpoint", "base", "graphs", "examples", "baseline", "output"):
        parser.add_argument(f"--{name}", type=Path)
    parser.add_argument("--split", choices=["train", "validation"])
    args = parser.parse_args()
    required = {
        "export": ("checkpoint", "base", "graphs", "examples"),
        "torch": ("checkpoint", "base", "examples", "output"),
        "onnx": ("checkpoint", "graphs", "examples", "output"),
        "node": ("checkpoint", "graphs", "examples", "output"),
        "compare": ("baseline", "output"),
    }
    for name in required[args.mode]:
        if getattr(args, name) is None:
            parser.error(f"--{name} is required in {args.mode} mode")
    torch.set_num_threads(2)
    if args.mode == "compare":
        return compare(args)
    if args.mode == "export":
        export(args)
    else:
        measure(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
