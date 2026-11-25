"""Head-level diagnostics for the same corpus used by the host's end-to-end evaluator."""
import argparse
import json
import torch
from .model import ModernBertSkill
from .data import read_examples, prepare_example
from .train import evaluate

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--examples", required=True)
    args = parser.parse_args()
    torch.set_num_threads(2)
    model, tokenizer = ModernBertSkill.load(args.checkpoint, local_files_only=True)
    groups = {}
    for row in read_examples(args.examples):
        key = f'{row.get("cohort", "legacy")}/{row["split"]}'
        groups.setdefault(key, []).append(prepare_example(row, tokenizer, model.recipe))
    print(json.dumps({key: evaluate(model, items) for key, items in groups.items()}))

if __name__ == "__main__":
    main()
