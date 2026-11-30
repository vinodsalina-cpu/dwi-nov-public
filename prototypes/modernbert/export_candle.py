"""Export the verified DWI checkpoint for a native Candle implementation.

This exports weights only; it does not implement or validate Candle inference.
"""
import argparse
import json
from pathlib import Path
import shutil

import torch
from safetensors.torch import save_file

from dwi_modernbert.model import ModernBertSkill


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError(args.output)

    model, _ = ModernBertSkill.load(args.checkpoint, base_directory=args.base)
    model.eval()
    if not (model.recipe.rewrite_refinement and model.recipe.structured_spans and model.recipe.binary_gate):
        raise ValueError("Expected the structured v13 checkpoint")

    # Compare the same encoder before and after merging the trained adapter. The
    # eventual Rust implementation must independently verify complete responses.
    ids = torch.tensor([[1, 42, 43, 2]], dtype=torch.long)
    with torch.inference_mode():
        before = model.encode(ids).clone()
        model.merge_adapter()
        after = model.encode(ids)
    torch.testing.assert_close(before, after, rtol=1e-4, atol=3e-5)

    args.output.mkdir(parents=True)
    try:
        # The embedding and decoder share storage. Store the matrix once under
        # the name Candle's ModernBERT implementation expects.
        weights = {name: tensor.detach().cpu().contiguous() for name, tensor in model.backbone.state_dict().items()
                   if name != "decoder.weight"}
        embedding = model.backbone.model.embeddings.tok_embeddings.weight
        if model.backbone.decoder.weight.data_ptr() != embedding.data_ptr():
            raise ValueError("Expected tied decoder and embedding weights")
        save_file(weights, str(args.output / "backbone.safetensors"))
        heads = {name: value.detach().cpu().contiguous() for name, value in model.head_parameters().items()
                 if not name.startswith("backbone.")}
        save_file(heads, str(args.output / "heads.safetensors"))
        model.backbone.config.save_pretrained(args.output)
        shutil.copytree(args.checkpoint / "tokenizer", args.output / "tokenizer")
        manifest = json.loads((args.checkpoint / "manifest.json").read_text())
        shutil.copyfile(args.checkpoint / "tokenizer/tokenizer.json", args.output / "tokenizer.json")
        decoder = {"recipe": manifest["recipe"], "width": model.backbone.config.hidden_size,
                   "base_revision": manifest["base_revision"], "bio_transitions": model.bio_transitions.tolist(),
                   "edit_transitions": model.edit_transitions.tolist()}
        (args.output / "decoder.json").write_text(json.dumps(decoder) + "\n")
        (args.output / "dwi-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    except BaseException:
        shutil.rmtree(args.output)
        raise


if __name__ == "__main__":
    main()
