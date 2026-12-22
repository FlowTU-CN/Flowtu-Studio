"""Offline ChordFormer Full inference; all positions are seconds from this clip's left edge."""
import contextlib
import json
import os
import sys
import tempfile
from math import ceil
from pathlib import Path

HERE = Path(__file__).resolve().parent
RUNTIME = (Path.home() / ".config" / "flowtu-workbench" / "analysis" / "chord-analysis")
sys.path[:0] = [str(RUNTIME / "packages"), str(RUNTIME / "upstream")]
sys.path.append(str(HERE.parent))
from flowtu_progress import report_stage
os.environ.setdefault("NUMBA_CACHE_DIR", str(RUNTIME / "numba"))
os.environ.setdefault("OMP_NUM_THREADS", "4")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import numpy as np
import soundfile as sf
from chord_spelling import spell_chord, tonic_for_fifths
from tonality import KEY_DETECTOR, confirm_cadence, detect_tonality

DETECTOR = "ChordFormer Full · 5-model ensemble"
WINDOW_SECONDS = 100
CONTEXT_SECONDS = 6
SILENCE_PEAK = 0.0000631


def add_segment(segments, start, end, raw):
    if end <= start:
        return
    if segments and segments[-1]["raw"] == raw and abs(segments[-1]["end"] - start) < 1e-6:
        segments[-1]["end"] = end
    else:
        segments.append({"start": start, "end": end, "raw": raw})


def alternate_signature(key):
    """Both spellings of these pitch collections fit a standard key signature."""
    if not key or key.get("regions") or abs(key["fifths"]) < 5:
        return None
    fifths = key["fifths"] + (12 if key["fifths"] < 0 else -12)
    return {"fifths": fifths, "mode": key["mode"], "root": tonic_for_fifths(fifths, key["mode"])}


def label_segments(segments, key):
    regions = key.get("regions", []) if key else []
    alternate = key.get("alternate") if key else None
    local_keys = []
    index = 0
    for chord in segments:
        # A held pivot chord has one name. Prefer the key around its midpoint
        # even if the acoustic estimate puts a modulation just after its onset.
        midpoint = (chord["start"] + chord["end"]) / 2
        while index < len(regions) and midpoint >= regions[index]["end"]:
            index += 1
        local_keys.append(regions[index] if index < len(regions) and midpoint >= regions[index]["start"] else key)
    for i, (chord, local) in enumerate(zip(segments, local_keys)):
        next_raw = None
        if i + 1 < len(segments) and local_keys[i + 1] is local:
            next_raw = segments[i + 1]["raw"]
        chord["label"] = spell_chord(chord["raw"], local, next_raw=next_raw)
        if alternate:
            alternate_label = spell_chord(chord["raw"], alternate, next_raw=next_raw)
            if alternate_label != chord["label"]:
                chord["alternateLabel"] = alternate_label


def mono_and_silence(path, wav):
    """Resist stereo phase cancellation. Keep silent intros, breaks and tails explicit."""
    silent = []
    quiet_from = None
    first = 0
    with sf.SoundFile(path) as source:
        rate = source.samplerate
        duration = len(source) / rate
        hop = max(1, round(rate * .025))
        with sf.SoundFile(wav, "w", samplerate=rate, channels=1, subtype="FLOAT") as out:
            for block in source.blocks(blocksize=hop * 256, dtype="float32", always_2d=True):
                if not np.isfinite(block).all():
                    raise ValueError("音频采样含有无效值。")
                mono = block.mean(axis=1)
                energy = np.mean(block ** 2, axis=0)
                if np.mean(mono ** 2) < np.max(energy) * .0001:
                    mono = block[:, int(energy.argmax())]
                out.write(mono)
                peaks = np.maximum.reduceat(np.abs(mono), np.arange(0, len(mono), hop))
                for i, peak in enumerate(peaks):
                    start = (first + i * hop) / rate
                    if peak <= SILENCE_PEAK:
                        if quiet_from is None:
                            quiet_from = start
                    elif quiet_from is not None:
                        if start - quiet_from >= .2:
                            silent.append((quiet_from, start))
                        quiet_from = None
                first += len(block)
    if quiet_from is not None and duration - quiet_from >= .2:
        silent.append((quiet_from, duration))
    return duration, silent


def recognize(path):
    with tempfile.TemporaryDirectory(prefix="flowtu-harmony-") as tmp:
        mono_path = Path(tmp) / "mono.wav"
        report_stage("decoding")
        duration, quiet = mono_and_silence(path, mono_path)
        result = {"duration": duration, "detector": DETECTOR, "keyDetector": KEY_DETECTOR,
                  "tonality": None, "chords": []}
        segments = result["chords"]
        if duration < .25 or quiet == [(0, duration)]:
            add_segment(segments, 0, duration, "N")
            label_segments(segments, None)
            return result
        report_stage("tonality")
        key = detect_tonality(mono_path)
        report_stage("model")
        from chordformer_cpu import ChordFormerFull
        import torch

        torch.set_num_threads(min(4, os.cpu_count() or 1))
        with contextlib.redirect_stdout(sys.stderr), torch.inference_mode():
            model = ChordFormerFull(RUNTIME / "chordformer")
            pos = 0.0
            windows = ceil(duration / WINDOW_SECONDS)
            completed = 0
            report_stage("chords", completed, windows)
            while pos < duration:
                end = min(duration, pos + WINDOW_SECONDS)
                left = max(0, pos - CONTEXT_SECONDS)
                right = min(duration, end + CONTEXT_SECONDS)
                wav = mono_path
                if left or right < duration or duration < 1:
                    with sf.SoundFile(mono_path) as source:
                        source.seek(round(left * source.samplerate))
                        samples = source.read(round(right * source.samplerate) - source.tell(), dtype="float32")
                        if duration < 1:
                            samples = np.pad(samples, (0, source.samplerate - len(samples)))
                        wav = Path(tmp) / "window.wav"
                        sf.write(wav, samples, source.samplerate, subtype="FLOAT")
                raw = model.recognize(wav)
                cursor = pos
                for event_start, event_end, chord in raw:
                    start = max(cursor, min(end, left + event_start))
                    stop = max(start, min(end, left + event_end))
                    add_segment(segments, cursor, start, "N")
                    add_segment(segments, start, stop, chord)
                    cursor = stop
                # Keep any sub-frame rounding tail attached to the last chord.
                tail = segments[-1]["raw"] if segments and end - cursor < .04 else "N"
                add_segment(segments, cursor, end, tail)
                pos = end
                completed += 1
                report_stage("chords", completed, windows)

        report_stage("spelling")
        if quiet:
            masked = []
            j = 0
            for item in segments:
                cursor, end = item["start"], item["end"]
                while j < len(quiet) and quiet[j][1] <= cursor:
                    j += 1
                k = j
                while k < len(quiet) and quiet[k][0] < end:
                    start_q, end_q = quiet[k]
                    add_segment(masked, cursor, min(end, start_q), item["raw"])
                    add_segment(masked, max(cursor, start_q), min(end, end_q), "N")
                    cursor = min(end, end_q)
                    k += 1
                add_segment(masked, cursor, end, item["raw"])
            result["chords"] = masked
        key = confirm_cadence(key, result["chords"])
        alternate = alternate_signature(key)
        if alternate:
            key["alternate"] = alternate
        if key:
            key.pop("acousticCandidates", None)
        result["tonality"] = key
        label_segments(result["chords"], key)
        return result


if __name__ == "__main__":
    print(json.dumps(recognize(sys.argv[1]), ensure_ascii=False, allow_nan=False))
