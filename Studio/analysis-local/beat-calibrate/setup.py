"""Recreate the isolated Python environment and verified offline Beat This! checkpoint."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent
RUNTIME = (Path.home() / ".config" / "flowtu-workbench" / "analysis" / "beat-calibrate")
WEIGHTS = RUNTIME / 'final0.ckpt'
SHA = '8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331'
URL = 'https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt'


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


if __name__ == '__main__':
    RUNTIME.mkdir(parents=True,exist_ok=True,mode=0o700)
    subprocess.run([sys.executable, '-m', 'venv', str(RUNTIME / 'venv')], check=True)
    python = RUNTIME / 'venv/bin/python'
    subprocess.run([str(python), '-m', 'pip', 'install', '-r', str(ROOT / 'requirements.txt')], check=True)
    if not WEIGHTS.exists() or digest(WEIGHTS) != SHA:
        with tempfile.NamedTemporaryFile(dir=RUNTIME, delete=False) as f:
            temp = Path(f.name)
        try:
            with urllib.request.urlopen(URL, timeout=120) as response, temp.open('wb') as stream:
                shutil.copyfileobj(response, stream)
            if digest(temp) != SHA:
                raise ValueError('Beat This! checkpoint checksum mismatch')
            temp.replace(WEIGHTS)
        finally:
            temp.unlink(missing_ok=True)
    print('本地节拍分析环境已准备好。')
