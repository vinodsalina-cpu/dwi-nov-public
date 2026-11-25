"""Owned, CPU-only JSON-lines worker. Artifacts and the pinned base must already exist locally."""
import argparse
import json
import sys
import torch
from .decode import infer, envelope
from .model import ModernBertSkill


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--base-directory")
    args = parser.parse_args()
    torch.set_num_threads(2)
    model, tokenizer = ModernBertSkill.load(args.checkpoint, local_files_only=True, base_directory=args.base_directory)
    model.eval()
    for line in sys.stdin:
        message = json.loads(line)
        parse_only = message.get("operation") == "parse"
        request = message["request"] if parse_only else message
        try:
            result = infer(model, tokenizer, request, parse_only=parse_only)
        except Exception as error:
            print(f"ModernBERT inference failed: {type(error).__name__}", file=sys.stderr, flush=True)
            result = {**envelope(request), "kind": "failed", "message": "ModernBERT inference failed; the source is unchanged."}
        print(json.dumps(result, ensure_ascii=True), flush=True)


if __name__ == "__main__":
    main()
