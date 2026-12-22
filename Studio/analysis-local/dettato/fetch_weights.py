"""Install Dettato's pinned official weights for subsequent offline inference."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
from pathlib import Path
import shutil
from tempfile import NamedTemporaryFile
from urllib.request import urlopen


ROOT = (Path.home() / ".config" / "flowtu-workbench" / "analysis" / "dettato") / "weights"
# Hugging Face revisions fix config and model card as well as tensors.
MODELS = {
    "dettato": ("a0d1e354d282c4ed458b83b287065587979b053e", "696d22c5341c6e3df1bdb5670cb7945b65aa36f06811dfa5dfe73dc06cd53be5"),
    "dettato-evidence": ("5633f28ee330a48bc31bdd3f9f98bb1a71206141", "25f06767a6ad72a9d409701b11ae500bd54622b3d7ddde8dd51152a148a3833a"),
    "dettato-grouper": ("5a94cea2329f53228d7bcf1fd6a9f8d9778cc75b", "4d46f18dc59201d4392b5ee31a3e0640ea89268cf1fa7b8b087dcd910193e07c"),
    "dettato-drums": ("97801f2328e32e4c87b12586aa81121f62cacacb", "fbdf6243f721dc2e445270671a9361104028d331b6b9d4641ce24102cdef9613"),
}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fetch(name):
    revision, expected = MODELS[name]
    folder = ROOT / name
    folder.mkdir(exist_ok=True, parents=True)
    for filename in ("config.json", "model.safetensors", "README.md"):
        target = folder / filename
        if filename == "model.safetensors" and target.exists() and digest(target) == expected:
            continue
        url = f"https://huggingface.co/kobimusic/{name}/resolve/{revision}/{filename}"
        with NamedTemporaryFile(dir=folder, delete=False) as stream:
            temp = Path(stream.name)
        try:
            with urlopen(url, timeout=120) as response, temp.open("wb") as stream:
                shutil.copyfileobj(response, stream)
            if filename == "model.safetensors" and digest(temp) != expected:
                raise ValueError(f"Checksum mismatch for {name}")
            temp.replace(target)
        finally:
            temp.unlink(missing_ok=True)
    print(f"{name} verified", flush=True)


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(fetch, MODELS))
