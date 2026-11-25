"""Build the self-contained native VSIX payload from the fixed, local v13 artifacts."""
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REVISION = '8949b909ec900327062f0ebf497f51aef5e6f0c8'
CHECKPOINT_HASH = '7170e3e40b7cebc34b3c5f3cf43057b38f459d20db923432d3feb9855838e369'
BASE_HASH = '340ac08b74eef0d7bdec2d7981a6a3d4249bf0e6aab60634b72ad02c2b8023a9'


def verify(path, expected):
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(block)
    if digest.hexdigest() != expected:
        raise ValueError(f'Unexpected artifact digest: {path.name}')


def shard_base(source, destination):
    """Use the standard Transformers sharded safetensors format without changing tensor values."""
    from safetensors import safe_open
    from safetensors.torch import save_file
    index, tensors = {}, {}
    size = total = 0
    def flush():
        filename = f'model-{len(set(index.values())) + 1:05d}.safetensors'
        save_file(tensors, destination / filename, metadata={'format': 'pt'})
        index.update(dict.fromkeys(tensors, filename))
        tensors.clear()
    with safe_open(source, framework='pt', device='cpu') as weights:
        for name in weights.keys():
            tensor = weights.get_tensor(name)
            count = tensor.numel() * tensor.element_size()
            if tensors and size + count > 32 * 1024 * 1024:
                flush()
                size = 0
            tensors[name] = tensor
            size += count
            total += count
        if tensors:
            flush()
    (destination / 'model.safetensors.index.json').write_text(json.dumps({'metadata': {'total_size': total}, 'weight_map': index}))


def main():
    if sys.platform not in ('linux', 'darwin'):
        raise SystemExit('Build on a supported native platform (Linux or macOS).')
    home = Path.home()
    python = os.environ.get('DWI_BUILD_PYTHON', str(home / '.dwi-modernbert-venv/bin/python'))
    checkpoint = Path(os.environ.get('DWI_BUILD_CHECKPOINT', home / 'dwi-models/modernbert-v13-evidence-midpoint-01a1f922'))
    base = Path(os.environ.get('DWI_BUILD_BASE', home / '.cache/huggingface/hub/models--answerdotai--ModernBERT-base/snapshots' / REVISION))
    verify(checkpoint / 'manifest.json', CHECKPOINT_HASH)
    manifest = json.loads((checkpoint / 'manifest.json').read_text())
    for name, expected in manifest['files'].items():
        verify(checkpoint / name, expected)
    verify(base / 'model.safetensors', BASE_HASH)
    info = json.loads(subprocess.check_output([python, '-c',
        'import sys,sysconfig,json,platform; from importlib.metadata import version; '
        'print(json.dumps([sys.base_prefix,sysconfig.get_path("purelib"),platform.python_version(),'
        '{k:version(k) for k in ("torch","peft","transformers","tokenizers","safetensors")}]))']))
    prefix, packages, python_version, libraries = info
    if libraries != manifest['libraries'] or not python_version.startswith('3.11.'):
        raise ValueError('Use the pinned libraries and the relocatable CPython 3.11 build.')
    prefix = Path(prefix)
    out = ROOT / 'out'
    out.mkdir(exist_ok=True)
    destination = out / 'modernbert'
    ignore = shutil.ignore_patterns('__pycache__', '*.pyc', 'tests')
    with tempfile.TemporaryDirectory(dir=out) as staging:
        payload = Path(staging) / 'modernbert'
        lib = payload / 'lib'
        (payload / 'bin').mkdir(parents=True)
        shutil.copy2(prefix / 'bin/python3.11', payload / 'bin/python3.11')
        shutil.copytree(prefix / 'lib/python3.11', lib / 'python3.11',
                        ignore=shutil.ignore_patterns('site-packages', '__pycache__', '*.pyc', 'test', 'tests'))
        library = 'libpython3.11.dylib' if sys.platform == 'darwin' else 'libpython3.11.so.1.0'
        shutil.copy2(prefix / 'lib' / library, lib)
        site = lib / 'python3.11/site-packages'
        shutil.copytree(packages, site, ignore=ignore)
        shutil.copytree(ROOT / 'prototypes/modernbert/dwi_modernbert', site / 'dwi_modernbert',
                        ignore=shutil.ignore_patterns('__pycache__', '*.pyc', 'train.py', 'evaluate.py'))
        shutil.copytree(checkpoint, payload / 'checkpoint')
        (payload / 'base').mkdir()
        shard_base(base / 'model.safetensors', payload / 'base')
        for name in ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json']:
            shutil.copy2(base / name, payload / 'base' / name)
        (payload / 'platform.json').write_text(json.dumps({'system': sys.platform, 'machine': platform.machine()}))
        subprocess.run([payload / 'bin/python3.11', '-I', '-B', '-c', 'import dwi_modernbert.worker'], check=True)
        if destination.exists():
            shutil.rmtree(destination)
        payload.rename(destination)
    print(f'Packaged ModernBERT v13 for {sys.platform}/{platform.machine()}', flush=True)


if __name__ == '__main__':
    main()
