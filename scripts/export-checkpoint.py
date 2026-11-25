"""Extract the fixed DWI checkpoint from a streaming container filesystem export."""
from pathlib import Path, PurePosixPath
import shutil
import sys
import tarfile

destination = Path(sys.argv[1])
checkpoint = PurePosixPath('home/coder/dwi-models/modernbert-v13-evidence-midpoint-01a1f922')
with tarfile.open(fileobj=sys.stdin.buffer, mode='r|*') as stream:
    for member in stream:
        path = PurePosixPath(member.name)
        if member.isfile() and path.is_relative_to(checkpoint) and '..' not in path.parts:
            output = destination / path.relative_to(checkpoint)
            output.parent.mkdir(parents=True, exist_ok=True)
            with output.open('xb') as target:
                shutil.copyfileobj(stream.extractfile(member), target)
if not (destination / 'manifest.json').is_file():
    sys.exit('Fixed checkpoint missing from container export')
