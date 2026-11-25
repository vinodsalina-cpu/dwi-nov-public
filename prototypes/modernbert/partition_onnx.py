"""Split v13 encoder initializers into standard ONNX external data files for VSIX packaging."""
import argparse
from pathlib import Path
from shutil import copyfile

import onnx
from onnx.external_data_helper import set_external_data


def partition(source, destination):
    model = onnx.load(source / "encoder.onnx", load_external_data=False)
    if any(tensor.data_location == onnx.TensorProto.EXTERNAL for tensor in model.graph.initializer):
        raise ValueError("Expected the original encoder export with embedded initializers.")
    destination.mkdir(parents=True, exist_ok=False)
    stream = None
    shard = 0
    try:
        for tensor in model.graph.initializer:
            data = tensor.raw_data
            if len(data) < 1024:
                continue
            offset = stream.tell() if stream is not None else 0
            if stream is None or offset + len(data) > 64 * 1024**2:
                if stream is not None:
                    stream.close()
                name = f"encoder-weights-{shard:02d}.bin"
                stream = (destination / name).open("xb")
                shard += 1
                offset = 0
            stream.write(data)
            set_external_data(tensor, name, offset=offset, length=len(data))
            tensor.ClearField("raw_data")
    finally:
        if stream is not None:
            stream.close()
    onnx.save(model, destination / "encoder.onnx")
    for name in ("plan.onnx", "spans.onnx", "decoder.json"):
        copyfile(source / name, destination / name)
    onnx.checker.check_model(str(destination / "encoder.onnx"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    partition(args.source, args.destination)
