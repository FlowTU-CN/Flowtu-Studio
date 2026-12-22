"""Install a pinned, checksummed OpenKeyScan 3 checkpoint and its MIT network definition."""
import argparse
import hashlib
import shutil
import tempfile
import urllib.request
from pathlib import Path

MODEL_DIR = (Path.home() / ".config" / "flowtu-workbench" / "analysis" / "chord-analysis") / "openkeyscan"
REVISION = "6a2915f43b3bf2c825ddf508e2a703ffd4df8fb6"
FILES = {
    "checkpoints/openkeyscan3.pt": "5610691be2b3aa21764c5978ca0c2524fcdbf600f09dcbda6c2da937745db600",
    "model.py": "729c7fe571be03008a59c370f9ef6caf74526413e9a7aaf6adaafd340da39641",
    "LICENSE": "b067c3dcb70970499fa58350e6327aa806ce3c92bfb01e77ea5df5bb951b125b",
}


def install(source=None, destination=MODEL_DIR):
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination) as temporary:
        for name, expected in FILES.items():
            target = Path(temporary) / Path(name).name
            if source:
                candidate = Path(source) / name
                if not candidate.is_file():
                    candidate = Path(source) / target.name
                shutil.copyfile(candidate, target)
            else:
                url = f"https://raw.githubusercontent.com/rekordcloud/openkeyscan-analyzer/{REVISION}/{name}"
                with urllib.request.urlopen(url, timeout=120) as response, target.open("wb") as output:
                    shutil.copyfileobj(response, output)
            with target.open("rb") as packed:
                if hashlib.file_digest(packed, "sha256").hexdigest() != expected:
                    raise ValueError(f"OpenKeyScan SHA-256 mismatch: {name}")
        for file in Path(temporary).iterdir():
            file.replace(destination / file.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, help="existing checkout of the pinned upstream source")
    parser.add_argument("--destination", type=Path, default=MODEL_DIR)
    args = parser.parse_args()
    install(args.source, args.destination)
