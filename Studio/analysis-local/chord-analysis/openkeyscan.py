"""OpenKeyScan 3 key estimates using the upstream CQT, class order, and MIT KeyNet."""
from functools import lru_cache
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import numpy as np
import soundfile as sf

MODEL_DIR = (Path.home() / ".config" / "flowtu-workbench" / "analysis" / "chord-analysis") / "openkeyscan"
CAMELOT_TO_KEY = np.array([20, 15, 22, 17, 12, 19, 14, 21, 16, 23, 18, 13,
                           11, 6, 1, 8, 3, 10, 5, 0, 7, 2, 9, 4])
SAMPLE_RATE = 44100
HOP = 8820


@lru_cache(maxsize=1)
def _model():
    import torch
    if torch.get_num_threads() > 4:
        torch.set_num_threads(4)
    spec = spec_from_file_location("openkeyscan_keynet", MODEL_DIR / "model.py")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    model = module.KeyNet(num_classes=24, in_channels=1, Nf=64, p=.3)
    state = torch.load(MODEL_DIR / "openkeyscan3.pt", map_location="cpu", weights_only=True)
    model.load_state_dict(state, strict=True)
    return model.eval()


def key_probabilities(path, start=0., end=None):
    """Return C..B major then C..B minor probabilities, or None for silence/very short clips."""
    import librosa
    import torch
    logits = np.zeros(24)
    frame_count = 0
    with sf.SoundFile(path) as audio, torch.inference_mode():
        rate = audio.samplerate
        first = max(0, min(len(audio), round(start * rate)))
        last = len(audio) if end is None else max(first, min(len(audio), round(end * rate)))
        audio.seek(first)
        # Preserve full-track pooling for normal excerpts; cap feature-map RAM on longer recordings.
        while audio.tell() < last:
            remaining = last - audio.tell()
            if remaining < 2 * rate:
                break
            count = remaining if remaining < 122 * rate else 120 * rate
            data = audio.read(count, dtype="float32", always_2d=True)
            signal = data.mean(axis=1)
            if np.max(np.abs(signal)) < 6e-5:
                continue
            if rate != SAMPLE_RATE:
                signal = librosa.resample(signal, orig_sr=rate, target_sr=SAMPLE_RATE)
            cqt = librosa.cqt(signal, sr=SAMPLE_RATE, hop_length=HOP, n_bins=105, bins_per_octave=24, fmin=65)
            features = np.log1p(np.abs(cqt[:, :-2]))
            x = torch.from_numpy(np.ascontiguousarray(features))[None, None]
            frames = features.shape[1]
            logits += frames * _model()(x)[0].numpy()
            frame_count += frames
    if not frame_count:
        return None
    logits /= frame_count
    p = np.exp(logits - logits.max())
    result = np.empty(24)
    result[CAMELOT_TO_KEY] = p / p.sum()
    return result
