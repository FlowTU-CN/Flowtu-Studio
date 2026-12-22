"""Detect beat/downbeat times locally and summarize supported tempo and meter changes."""
from itertools import groupby
import json
import os
from pathlib import Path
import sys
from importlib.util import find_spec

ROOT = Path(__file__).resolve().parent
if find_spec('beat_this') is None:
    sys.path.insert(0, str((Path.home() / ".config" / "flowtu-workbench" / "analysis" / "beat-calibrate") / 'packages'))
sys.path.append(str(ROOT.parent))
from flowtu_progress import report_stage

import numpy as np
import soundfile as sf
import soxr
from scipy.ndimage import median_filter, percentile_filter
from scipy.signal import find_peaks

RATE = 22050
DET = 'Beat This! final0'


def audio_mono(path):
    # Downmix and resample in blocks: an entire stereo file need not live in RAM.
    with sf.SoundFile(path) as src:
        duration = len(src) / src.samplerate
        if not len(src):
            return np.empty(0), 0
        resampler = soxr.ResampleStream(src.samplerate, RATE, 1, dtype='float32')
        chunks = []
        for block in src.blocks(blocksize=65536, dtype='float32', always_2d=True):
            if not np.isfinite(block).all():
                raise ValueError('音频含无效采样。')
            mono = block.mean(axis=1)
            # Opposite-polarity stereo can cancel a perfectly audible recording.
            if np.max(np.abs(mono)) < 1e-4 * np.max(np.abs(block)):
                mono = block[:, 0].copy()
            chunks.append(resampler.resample_chunk(mono, last=src.tell() == len(src)))
    return np.concatenate(chunks), duration


def envelope(signal, frame):
    return np.sqrt(np.mean(signal[:len(signal)//frame*frame].reshape(-1, frame)**2, axis=1))


def neural_beats(signal):
    report_stage("model")
    import torch
    from beat_this.inference import Audio2Beats

    weights = (Path.home() / ".config" / "flowtu-workbench" / "analysis" / "beat-calibrate") / 'final0.ckpt'
    if not weights.is_file():
        raise ValueError('找不到本地节拍模型，请运行 analysis-local/beat-calibrate/setup.py。')
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    model = Audio2Beats(checkpoint_path=str(weights), device='cpu', dbn=False)
    beats, downs = [], []
    # Outer chunks bound spectrogram memory; retain each chunk's central region.
    stride, context = 120 * RATE, 8 * RATE
    windows = range(0, len(signal), stride)
    report_stage("beats", 0, len(windows))
    for i, start in enumerate(windows):
        lo, hi = max(0, start-context), min(len(signal), start+stride+context)
        bb, dd = model(signal[lo:hi], RATE)
        for dest, events in [(beats, bb), (downs, dd)]:
            dest.extend(float(t + lo / RATE) for t in events if start <= lo+t*RATE < min(start+stride, len(signal)))
        report_stage("beats", i + 1, len(windows))
    return np.asarray(beats), np.asarray(downs)


def regularity(times):
    periods = np.diff(times)
    if not len(periods):
        return 0
    expected = median_filter(periods, 7, mode='nearest')
    return float(np.mean((periods > .16) & (periods < 2.5) & (np.abs(periods / expected - 1) < .15)))


def pulse_reference(rms, hop, neural):
    # For a sharply articulated click/drum recording, independent periodic attacks
    # can resolve a model's half-time drift or spurious duple downbeats in odd meter.
    high = float(np.percentile(rms, 98))
    if np.mean(rms < .09 * high) < .45:
        return None
    peaks, _ = find_peaks(np.pad(rms, (1, 1)), distance=max(1, round(.115/hop)), prominence=high*.10)
    peaks -= 1
    if len(peaks) < 8:
        return None
    strengths = rms[peaks]
    keep = strengths > np.percentile(strengths, 95)*.18
    peaks, strengths = peaks[keep], strengths[keep]
    if len(peaks) < 8:
        return None
    attacks = []
    for p, strength in zip(peaks, strengths):
        s = p
        while s > 0 and p-s < round(.045/hop) and rms[s-1] > .12*strength:
            s -= 1
        attacks.append(s*hop)
    times = np.asarray(attacks)
    if regularity(times) < .90:
        return None
    # Require broad agreement with the learned tactus when it was detectable.
    if len(neural) >= 6:
        idx = np.searchsorted(neural, times)
        gap = np.minimum(abs(neural[np.clip(idx-1, 0, len(neural)-1)]-times),
                         abs(neural[np.clip(idx, 0, len(neural)-1)]-times))
        if np.mean(gap < .065) < .56:
            return None
    # In duple meter half of all pulses can be loud. An odd-window median
    # then oscillates with the accents; compare to the local quieter pulses.
    accents = strengths > 1.72 * percentile_filter(strengths, 35, size=15, mode='reflect')
    return times, times[accents]


def ternary_subdivision(rms, hop, beats, first, last):
    # Evidence for two subdivisions between main beats on multiple consecutive
    # pulses. Require activity in BOTH thirds and little in the middle.
    votes = []
    for i in range(first, min(last, len(beats)-1, first+16)):
        a, b = beats[i:i+2]
        if b <= a:
            continue
        def energy(fraction):
            center = round((a+(b-a)*fraction)/hop)
            radius = max(1, round((b-a)*.044/hop))
            win = rms[max(0,center-radius):center+radius+1]
            return float(max(win, default=0))
        thirds = min(energy(1/3), energy(2/3))
        votes.append(thirds > max(energy(.5)*1.65, energy(0)*.045, 1e-5))
    return len(votes) >= 4 and np.mean(votes) > .72


def coalesce_subdivisions(beats, downbeats):
    """Keep the local pulse when the tracker switches to exact subdivisions."""
    if len(beats) < 10:
        return beats, downbeats, False
    baseline = float(np.median(np.diff(beats[:8])))
    kept, history, i = [0], [], 1
    excluded = 0
    previous_factor = 1
    while i < len(beats):
        last = beats[kept[-1]]
        period = float(np.median(history[-7:])) if history else baseline
        gap = beats[i]-last
        factor = round(period/gap) if gap > 0 else 0
        accepted_factor = 1
        if factor in (2, 3, 4) and abs(factor*gap/period - 1) < .16:
            end = min(len(beats), i+factor+1)
            candidate = i + int(np.argmin(np.abs(beats[i:end]-last-period)))
            if candidate > i and abs((beats[candidate]-last)/period-1) < .08:
                excluded += candidate-i
                accepted_factor = factor
                i = candidate
            elif previous_factor == factor and beats[-1]-last < period*.92:
                break
        history.append(beats[i]-last)
        kept.append(i)
        i += 1
        previous_factor = accepted_factor
    chosen = beats[kept]
    return chosen, downbeats[np.isin(downbeats, chosen)], excluded >= 3


def meter_map(beats, downbeats, rms, hop):
    if len(downbeats) < 3:
        return []
    idx = np.unique([int(np.clip(np.searchsorted(beats, t), 0, len(beats)-1)) for t in downbeats])
    sizes = np.diff(idx)
    meters = []
    for bar_count, group in groupby(enumerate(sizes), key=lambda pair: pair[1]):
        batch = list(group)
        if bar_count not in (2,3,4,5,6,7,8,9,12) or len(batch) < (3 if bar_count > 4 else 2):
            continue
        first, last = idx[batch[0][0]], idx[batch[-1][0]+1]
        num, den, q = int(bar_count), 4, 1.
        if bar_count in (2,3,4) and ternary_subdivision(rms, hop, beats, first, last):
            num, den, q = num*3, 8, 1.5
        elif bar_count >= 5 and np.median(np.diff(beats[first:last+1])) < .395:
            den, q = 8, .5
        if meters and (meters[-1]['numerator'], meters[-1]['denominator']) == (num,den):
            continue
        meters.append(dict(time=round(float(beats[first]),5),numerator=num,denominator=den,
                           beatQuarters=q,confidence=round(min(.96,.60+.08*len(batch)),2)))
    return meters


def tempo_map(beats, meters):
    quarter = np.ones(len(beats)-1)
    if meters:
        quarter[:] = meters[0]['beatQuarters']
        for meter in meters[1:]:
            quarter[beats[:-1] >= meter['time']-.0001] = meter['beatQuarters']
    periods = np.diff(beats)/quarter
    # Discard isolated missed/extra pulses as tempo-change evidence. Sustained
    # changes survive the median and can introduce time markers within a bar.
    smooth = median_filter(periods, 5, mode='nearest')
    typical = np.median(smooth)
    smooth = np.where((smooth > .18) & (smooth < 2.50), smooth, typical)
    starts = [0]
    for i in range(3, len(periods)-2):
        prev = starts[-1]
        if i-prev < 3:
            continue
        baseline = np.median(smooth[prev:i])
        ahead = smooth[i:i+3]
        if np.all(ahead > baseline*1.041) or np.all(ahead < baseline/1.041):
            starts.append(i)
    result = []
    for start, stop in zip(starts, starts[1:]+[len(periods)]):
        values = periods[start:stop]
        center = np.median(smooth[start:stop])
        valid = np.abs(values / center - 1) < .18
        period = np.average(values[valid], weights=quarter[start:stop][valid]) if np.any(valid) else center
        result.append(dict(time=round(float(beats[start]),5) if start else 0,
                           bpm=round(float(np.clip(60/period,24,320)),2)))
    return result


def analyze(path):
    report_stage("decoding")
    signal, duration = audio_mono(path)
    result = dict(duration=duration, beats=[], downbeats=[], bpm=None, meters=[], tempos=[],
                  confidence=0, warnings=[], detector=DET)
    def unusable(message):
        result['warnings'].append(message)
        return result
    if duration < 1.5 or np.max(abs(signal), initial=0) < 1e-5:
        return unusable('音频太短或接近静音，无法确定节拍。')
    coarse = envelope(signal, round(RATE*.050))
    low, high = np.percentile(coarse, [5,95])
    if high > 0 and high-low < high*.11:
        return unusable('未发现稳定的节奏变化。')
    beat, down = neural_beats(signal)
    report_stage("pulse")
    frame = round(RATE*.005)
    rms, hop = envelope(signal, frame), frame/RATE
    reference = pulse_reference(rms, hop, beat)
    if reference is not None:
        beat, down = reference
        result['detector'] += ' + 瞬态校对'
    else:
        beat, down, changed = coalesce_subdivisions(beat, down)
        if changed:
            result['warnings'].append('局部有倍速或细分拍的歧义，已优先保留相邻段落的基本拍。')
    regular = regularity(beat)
    if len(beat) < 5 or regular < .55:
        return unusable('可靠的连续拍点不足，建议选择有清晰节奏的较长片段。')
    report_stage("tempo")
    meters = meter_map(beat,down,rms,hop)
    tempos = tempo_map(beat,meters)
    result.update(beats=np.round(beat,5).tolist(),downbeats=np.round(down,5).tolist(),
                  meters=meters,tempos=tempos,bpm=tempos[0]['bpm'],
                  confidence=round(min(.97,.45+.52*regular)*min(1,len(beat)/12),2))
    if not meters:
        result['warnings'].append('小节重音不够明确，建议试听或手动选择拍号。')
    if any(m['numerator'] not in (3,4) or m['denominator'] != 4 for m in meters):
        result['warnings'].append('非常规或复合拍的记谱方式可能有多种，请试听确认。')
    gaps = np.diff(beat)
    if np.any(gaps > 2.5 * median_filter(gaps, 9, mode='nearest')):
        result['warnings'].append('有一段听不到连续拍点，可能存在休止或漏拍。建议听完停顿再决定是否校准到固定速度。')
    if regular < .84:
        result['warnings'].append('局部拍点不规则，应用前请试听。')
    return result


if __name__ == '__main__':
    try:
        print(json.dumps(analyze(sys.argv[1]), ensure_ascii=False, allow_nan=False))
    except Exception as error:
        sys.exit(str(error))
