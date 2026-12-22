"""Install the pinned ChordFormer Full model and the LV-Chordia feature/decoder code."""
import argparse
import fcntl
from hashlib import file_digest
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

from chordformer_cpu import prepare_architecture
from install_openkeyscan import install as install_key_model

ROOT = Path(__file__).resolve().parent
RUNTIME = (Path.home() / ".config" / "flowtu-workbench" / "analysis" / "chord-analysis")
CF_REV = "3da11c078c802b3f5a2ff0f6f8ec184a41537844"
CF_SHA = "1a6ee9aa4b3d0891caa3b4c1d58260edb428d0dda976ff758682015d82109152"
LV_REV = "d8ab9ac99bce081bb79065d717f96e2c3b2099c8"
LV_SHA = "d39ac1e004a58ed0fb7825f175bf62a50fcc0d451832f61807cb58b4fa33d1a3"
# Cross-checked against SheetSage2 commit 7cb7b16233d2f5ccb4d3295c2b501fdc31bc0384.
WEIGHT_SHA = (
    "2c496ad69036bd58e59a78ec1f42f60c23840c20553f08c8dd8f93b0711f5c57",
    "c6072f4237bc64472bb0efc5e6ced5a8e76b15fd5a171d6b250fe88029d6647d",
    "239a96e76da24c0d654739d2657e1f8341dd649cb052ce90437b4b22a8ff6e51",
    "0e04b933293ad7cb6895c91a63aa6940832adb46a1b895e77afd3d837a24af1b",
    "e46e18ff3f2b3f8bef8446b744f4b544d4e6d98cf937ae2b98d42bb22b3da906",
)
CF_FILES = {"confor_head16.py", "data/full_chord_list.txt", "README.MD"}
CF_WEIGHTS = {f"cache_data/chordformer_head16(1.0,1.0)_s{i}.best.sdict": digest
              for i, digest in enumerate(WEIGHT_SHA)}


def verify(path, expected):
    with path.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"{path.name} 的 SHA-256 与固定版本不符。")


def unpack(local_archive, repo, rev, expected, work, destination, selected):
    if local_archive:
        archive = local_archive
    else:
        archive = work / (destination.name + ".tar.gz")
        url = f"https://codeload.github.com/{repo}/tar.gz/{rev}"
        with urllib.request.urlopen(url, timeout=120) as source, archive.open("wb") as output:
            shutil.copyfileobj(source, output)
    verify(archive, expected)
    prefix = f"{repo.split('/')[-1]}-{rev}"
    with tarfile.open(archive, "r|gz") as bundle:
        for member in bundle:
            parts = PurePosixPath(member.name).parts
            if not member.isfile() or len(parts) < 2 or parts[0] != prefix or ".." in parts:
                continue
            if selected("/".join(parts[1:])):
                path = destination.joinpath(*parts[1:])
                path.parent.mkdir(parents=True, exist_ok=True)
                with bundle.extractfile(member) as source, path.open("wb") as output:
                    shutil.copyfileobj(source, output)


def publish(staged):
    target = RUNTIME / staged.name
    if not target.exists():
        staged.rename(target)
        return
    # Every replaced file is complete. Preserve other installed assets and any in-flight readers.
    for source in staged.rglob("*"):
        if source.is_file():
            output = target / source.relative_to(staged)
            output.parent.mkdir(parents=True, exist_ok=True)
            source.replace(output)


def install_python():
    active = RUNTIME / "venv"
    # The API may already be serving requests with a bundled or shared interpreter.
    # Activate a freshly created environment only after pip succeeds.
    version = f"{sys.version_info.major}.{sys.version_info.minor}"
    destination = active if active.exists() else RUNTIME / "python-envs" / version
    subprocess.run([sys.executable, "-m", "venv", str(destination)], check=True)
    python = destination / "bin/python"
    subprocess.run([str(python), "-m", "pip", "install", "-r", str(ROOT / "requirements.txt")], check=True)
    return destination


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="作者固定版本的 ChordFormer 源档（含五个权重）")
    parser.add_argument("--lv-archive", type=Path, help="固定版本的 LV-Chordia 源档")
    parser.add_argument("--key-source", type=Path, help="固定版本 OpenKeyScan 源码目录或已打包的模型目录")
    parser.add_argument("--models-only", action="store_true", help="已有可用的 Python 依赖时仅安装模型与代码")
    args = parser.parse_args()

    RUNTIME.mkdir(parents=True,exist_ok=True,mode=0o700)
    with (RUNTIME / ".install.lock").open("a") as lock, tempfile.TemporaryDirectory(dir=RUNTIME) as temp:
        fcntl.flock(lock, fcntl.LOCK_EX)
        work = Path(temp)
        decoder = work / "upstream"
        model = work / "chordformer"
        unpack(args.lv_archive, "openmirlab/lv-chordia", LV_REV, LV_SHA, work, decoder,
               lambda name: name.startswith("lv_chordia/") or name == "LICENSE")
        unpack(args.archive, "mwaseemrandhawa/ChordFormer", CF_REV, CF_SHA, work, model,
               lambda name: name in CF_FILES or name in CF_WEIGHTS)
        for name, digest in CF_WEIGHTS.items():
            verify(model / name, digest)
        prepare_architecture(model)
        key_model = work / "openkeyscan"
        cached = RUNTIME / key_model.name
        install_key_model(args.key_source or (cached if (cached / "openkeyscan3.pt").is_file() else None),
                          destination=key_model)
        environment = None if args.models_only else install_python()
        publish(decoder)
        publish(model)
        publish(key_model)
        if environment is not None and environment != RUNTIME / "venv":
            (RUNTIME / "venv").symlink_to(environment.relative_to(RUNTIME), target_is_directory=True)
    print("本机和弦与调性模型均已安装并通过校验。")


if __name__ == "__main__":
    main()
