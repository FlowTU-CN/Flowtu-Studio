"""FlowTU's local Dettato worker. Read a WAV, write clip-relative MIDI events as JSON."""
import argparse
from importlib.util import find_spec
import json
import math
import os
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parent
RUNTIME = (Path.home() / ".config" / "flowtu-workbench" / "analysis" / "dettato")
if find_spec("dettato") is None:
    sys.path.insert(0, str(RUNTIME / "packages"))
sys.path.append(str(ROOT.parent))
from flowtu_progress import report_stage
os.environ["DETTATO_WEIGHTS"] = str(RUNTIME / "weights")
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")


def transcribe(path):
    import numpy as np
    import soundfile as sf

    report_stage("decoding")
    audio, rate = sf.read(path, dtype="float32", always_2d=True)
    if not len(audio) or not np.isfinite(audio).all():
        raise ValueError("音频为空或含无效采样。")
    duration = len(audio) / rate
    peak = np.abs(audio).max()
    if peak < 1e-7:
        return {"duration": duration, "tracks": []}
    mono = audio.mean(axis=1)
    # In a fully out-of-phase stereo recording the mean can cancel a real signal.
    if audio.shape[1] == 2 and np.abs(mono).max() < 1e-4 * peak:
        mono = audio[:, 0].copy()
    del audio

    report_stage("model")
    import torch
    from dettato import Dettato

    torch.set_num_threads(min(8, os.cpu_count() or 1))
    model = Dettato.from_pretrained()
    print(f"Dettato 2.0.1 · {model.device}", file=sys.stderr, flush=True)
    # Short selections need enough context for the drum model's largest STFT.
    if len(mono) < rate:
        mono = np.pad(mono, (0, rate - len(mono)))
    report_stage("transcribing")
    result = model.transcribe(mono, rate=rate)
    report_stage("notes")
    tracks = []
    for track in result.tracks:
        notes = []
        for onset, offset, pitch, velocity in track.notes:
            if not all(math.isfinite(value) for value in (onset, offset, pitch, velocity)):
                raise ValueError("模型输出含无效音符。")
            start, end = max(0.0, float(onset)), min(duration, float(offset))
            if end > start:
                notes.append({"pitch": int(pitch), "start": start, "duration": end - start,
                              "velocity": max(1, min(127, round(float(velocity))))})
        if notes:
            notes.sort(key=lambda note: (note["start"], note["pitch"]))
            tracks.append({"name": track.name, "program": int(track.program),
                           "isDrum": bool(track.is_drum), "notes": notes})
    return {"duration": duration, "tracks": tracks}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(transcribe(args.input), separators=(",", ":"), allow_nan=False))
    except Exception as error:
        print(f"Dettato 转录失败：{error}", file=sys.stderr)
        sys.exit(1)
