"""Acoustic major/minor and key signature estimates in clip-relative seconds."""
from dataclasses import dataclass

import numpy as np
import soundfile as sf
from scipy.fft import next_fast_len, rfft
from scipy.signal import find_peaks, resample_poly

from chord_spelling import CHORD, _pitch, spell_chord, tonic_for_fifths
from openkeyscan import key_probabilities

KEY_DETECTOR = "OpenKeyScan 3"

# Krumhansl–Kessler key profiles. A Pearson correlation compares each rotation
# with the pitch-class energies. The separate bass contour helps locate the tonic.
_PROFILES = (
    (6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88),
    (6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17),
)
_TEMPLATES = np.array([np.roll(p, i) for p in _PROFILES for i in range(12)])
_TEMPLATES -= _TEMPLATES.mean(axis=1, keepdims=True)
_TEMPLATES /= np.linalg.norm(_TEMPLATES, axis=1, keepdims=True)
# Use the conventional signature with the fewest accidentals. At ±6 either
# spelling is defensible. Choose one reproducibly for audio with no score.
_FIFTHS = (
    (0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5),
    (-3, 4, -1, -6, 1, -4, 3, -2, 5, 0, -5, 2),
)
_STEP = .5


@dataclass
class TonalFrames:
    chroma: np.ndarray
    bass: np.ndarray
    duration: float


def _summarize_frame(magnitudes, hz_per_bin):
    peaks, _ = find_peaks(magnitudes, height=magnitudes.max() * .035)
    if not len(peaks) or magnitudes.max() <= 1e-6:
        return None
    # Narrow, sustained partials are more informative than broadband drum hits.
    floor = np.median(magnitudes)
    peaks = peaks[magnitudes[peaks] > 8 * max(1e-9, floor)]
    if not len(peaks):
        return None
    power = magnitudes ** 2
    around_peaks = np.unique(np.clip(peaks[:, None] + np.arange(-2, 3), 0, len(power) - 1))
    concentration = power[around_peaks].sum() / max(power.sum(), 1e-20)
    if concentration < .52:
        return None
    # Quadratic interpolation on log magnitudes reduces bass-bin detuning.
    triplet = np.log(np.maximum(magnitudes[peaks[:, None] + [-1, 0, 1]], 1e-15))
    left, center, right = triplet.T
    offset = np.clip(.5 * (left - right) / np.minimum(left - 2 * center + right, -1e-9), -.5, .5)
    hz = (peaks + offset) * hz_per_bin
    notes = 69 + 12 * np.log2(hz / 440)
    weights = magnitudes[peaks] ** .78
    notes_rounded = np.rint(notes).astype(int)
    weights *= np.maximum(.12, 1 - 2 * np.abs(notes - notes_rounded))
    chroma = np.bincount(notes_rounded % 12, weights, minlength=12)
    # Keep the lowest strong partial and nearby pitches for bass evidence.
    strong = hz[magnitudes[peaks] >= .19 * magnitudes[peaks].max()]
    bass_weights = weights * (hz <= min(380., 1.65 * strong.min()))
    bass = np.bincount(notes_rounded % 12, bass_weights, minlength=12)
    return chroma / chroma.sum(), bass / max(bass.sum(), 1e-12)


def _read_frames(path):
    chroma, bass = [], []
    with sf.SoundFile(path) as source:
        rate = source.samplerate
        duration = len(source) / rate
        down = max(1, rate // 11025)
        analysis_rate = rate / down
        width = max(32, round(.18 * analysis_rate))
        n_fft = next_fast_len(2 * width)
        window = np.hanning(width)
        hz_per_bin = analysis_rate / n_fft
        lo = max(1, round(40 / hz_per_bin))
        hi = min(n_fft // 2, round(2300 / hz_per_bin))
        for data in source.blocks(blocksize=max(1, round(_STEP * rate)), dtype='float32', always_2d=True):
            if not len(data):
                continue
            vector = data[:, 0] if data.shape[1] == 1 else data.mean(axis=1)
            if down > 1:
                vector = resample_poly(vector, 1, down)
            pooled = np.zeros((2, 12))
            if len(vector) >= width and hi > lo and np.max(np.abs(vector)) > 6e-5:
                frames = np.lib.stride_tricks.sliding_window_view(vector, width)[::max(1, width // 2)]
                spectra = np.abs(rfft(frames * window, n=n_fft))
                spectra[:, :lo] = 0
                spectra = spectra[:, :hi + 1]
                for spectrum in spectra:
                    profile = _summarize_frame(spectrum, hz_per_bin)
                    if profile is not None:
                        pooled += profile
                pooled /= len(spectra)
            chroma.append(pooled[0])
            bass.append(pooled[1])
    return TonalFrames(np.array(chroma).reshape(-1, 12), np.array(bass).reshape(-1, 12), duration)


def _unit(pc):
    centered = pc - pc.mean()
    return centered / max(1e-8, np.linalg.norm(centered))


def _rank(frames, lo, hi):
    chroma = frames.chroma[lo:hi]
    voiced = chroma.sum(axis=1) > .35
    if voiced.sum() < 4:
        return None
    chroma = chroma[voiced]
    chroma = chroma / chroma.sum(axis=1, keepdims=True)
    average = chroma.mean(axis=0)
    # A sustained voicing or a one-note ostinato does not establish a key.
    if (np.mean(np.abs(chroma - average).sum(axis=1)) < .22 or
            (average > .045).sum() < 4 or np.linalg.norm(average - average.mean()) < .075):
        return None
    bass = frames.bass[lo:hi][voiced]
    bass_pc = bass.mean(axis=0)
    scores = .82 * (_TEMPLATES @ _unit(average)) + .18 * (_TEMPLATES @ _unit(bass_pc))
    # The third actually sounding above a tonic bass is stronger evidence for
    # major versus minor than a passing melodic third elsewhere in the piece.
    roots = np.arange(12)
    thirds = chroma[:, (roots + 4) % 12] - chroma[:, (roots + 3) % 12]
    quality = (thirds * bass).mean(axis=0)
    scores += 1.2 * np.r_[quality, -quality]
    # Tonic arrival is evidence when the relative major and minor share a scale.
    # Cap the effect so a final dominant or an inversion cannot dictate the key.
    end_bass = bass[-min(3, len(bass)):].mean(axis=0)
    scores += .075 * np.tile(end_bass, 2)
    winner = int(np.argmax(scores))
    gap = scores[winner] - np.partition(scores, -2)[-2]
    if scores[winner] < .55 or gap < .035:
        return None
    # Internal evidence score, not a calibrated probability.
    confidence = min(.99, .45 * scores[winner] + 1.8 * gap + .15)
    return winner, float(confidence)


def _key(index, confidence):
    mode, pc = divmod(index, 12)
    fifths = _FIFTHS[mode][pc]
    mode = ('major', 'minor')[mode]
    return {'root': tonic_for_fifths(fifths, mode), 'mode': mode,
            'fifths': fifths, 'confidence': round(confidence, 3)}


def _stable_keys(frames):
    # Compare overlapping 20 s phrases; do not act on an isolated key estimate.
    block_count = len(frames.chroma)
    runs = []
    for center in range(0, block_count, 4):
        lo = max(0, min(center - 20, block_count - 40))
        result = _rank(frames, lo, min(block_count, lo + 40))
        winner = result[0] if result else None
        if runs and runs[-1][0] == winner:
            runs[-1][2] = center
        else:
            runs.append([winner, center, center])
    stable = []
    for winner, start, end in runs:
        if winner is None or end - start < 24:
            continue
        if stable and stable[-1][0] == winner:
            stable[-1][2] = end
        else:
            stable.append([winner, start, end])
    return stable


def _regional_keys(frames):
    if frames.duration < 32:
        return []
    anchors = _stable_keys(frames)
    if len(anchors) < 2:
        return []
    boundaries = [0]
    for (key_a, first, last), (key_b, following, final) in zip(anchors, anchors[1:]):
        # Refine the boundary within overlapping analysis windows using which
        # key better explains the pitch content on either side of the cut.
        lo = max(first + 2, last - 18)
        hi = min(final - 2, following + 18)
        diff = _TEMPLATES[key_a] - _TEMPLATES[key_b]
        evidence = (.82 * frames.chroma[lo:hi] + .18 * frames.bass[lo:hi]) @ diff
        best = lo + int(np.argmax(np.r_[0., evidence.cumsum()]))
        boundaries.append(best)
    boundaries.append(len(frames.chroma))
    regions = []
    for (key, _, _), lo, hi in zip(anchors, boundaries, boundaries[1:]):
        if hi - lo < 24:
            return []
        local = _rank(frames, lo, hi)
        if not local or local[0] != key:
            return []
        regions.append({**_key(*local), 'start': lo * _STEP,
                        'end': frames.duration if hi == len(frames.chroma) else hi * _STEP})
    return regions


def _spell_regions(regions):
    # Keep the prevailing signature as the anchor. When it has equal-cost sharp
    # and flat spellings, the neighboring keys can settle the choice.
    times = {}
    for region in regions:
        key = (region['fifths'], region['mode'])
        times[key] = times.get(key, 0.) + region['end'] - region['start']
    peak = max(times.values())
    dominant = next(i for i, r in enumerate(regions) if times[r['fifths'], r['mode']] >= peak - 1)
    anchor = dominant
    if abs(regions[dominant]['fifths']) == 6:
        decisive = [i for i, r in enumerate(regions) if abs(r['fifths']) != 6]
        if decisive:
            anchor = max(decisive, key=lambda i: times[regions[i]['fifths'], regions[i]['mode']])
    for walk in (range(anchor + 1, len(regions)), range(anchor - 1, -1, -1)):
        previous = regions[anchor]['fifths']
        for i in walk:
            region = regions[i]
            conventional = region['fifths']
            alternatives = [s for s in (conventional, conventional - 12, conventional + 12) if abs(s) <= 7]
            # Prefer a closely related signature (Db -> Gb, B -> F#);
            # each additional accidental adds a small notation cost.
            previous = min(alternatives, key=lambda s: abs(s - previous) + abs(s))
            region.update(fifths=previous, root=tonic_for_fifths(previous, region['mode']))
    return regions[dominant]


def _has_tonal_content(frames):
    """A 24-class network always returns a key, even for noise or a held chord."""
    chroma = frames.chroma
    level = chroma.sum(axis=1)
    voiced = level > .35
    if voiced.sum() < 4:
        return False
    normalized = chroma[voiced] / level[voiced, None]
    mean = normalized.mean(axis=0)
    return ((mean > .045).sum() >= 4 and
            np.mean(np.abs(normalized - mean).sum(axis=1)) >= .22)


def detect_tonality(mono_path):
    """Estimate global key from the recording before decoding any chord labels."""
    frames = _read_frames(mono_path)
    if not _has_tonal_content(frames):
        return None
    probs = key_probabilities(mono_path)
    if probs is None:
        return None
    winner = int(probs.argmax())
    prior = _rank(frames, 0, len(frames.chroma))
    # A short excerpt can produce a near tie; use the pitch profile as a tiebreaker.
    if frames.duration < 24 and prior and probs[prior[0]] >= .8 * probs[winner]:
        winner = prior[0]
    if probs[winner] < .23 and (not prior or prior[0] != winner):
        return None
    regions = _regional_keys(frames)
    if regions:
        # A recurring chord loop can look like repeated modulations to local
        # templates. Each sustained change needs support in the CNN evidence.
        for region in regions:
            local = key_probabilities(mono_path, region['start'], region['end'])
            mode = 0 if region['mode'] == 'major' else 1
            index = 12 * mode + _FIFTHS[mode].index(region['fifths'])
            if local is None or local.argmax() != index:
                regions = []
                break
    candidates = [_key(int(i), float(probs[i])) for i in np.argsort(probs)[-4:][::-1]]
    global_key = _key(winner, float(probs[winner]))
    if regions:
        prevailing = _spell_regions(regions)
        if prevailing['mode'] == global_key['mode'] and _pitch(prevailing['root']) == winner % 12:
            global_key.update(fifths=prevailing['fifths'], root=prevailing['root'])
    return dict(global_key, regions=regions, acousticCandidates=candidates)


def _chord_mode(quality):
    if quality.startswith('min'):
        return 'minor'
    if quality.startswith('maj'):
        return 'major'
    return None


def confirm_cadence(key, chords):
    """Check a close tonal alternative against recurrent authentic cadences.

    A secondary dominant in the middle of a song alone cannot establish its
    global tonic. Require the same bookending tonic and a final V7–I or V7–i.
    """
    if not key or key['regions']:
        return key
    voiced = []
    for event in chords:
        parsed = CHORD.fullmatch(event['raw'])
        if parsed and event['end'] - event['start'] >= .5:
            letter, accidental, quality, _ = parsed.groups()
            voiced.append((_pitch(letter + accidental), quality, event))
    if len(voiced) < 5:
        return key
    root, last_quality, _ = voiced[-1]
    mode = _chord_mode(last_quality)
    if mode is None or voiced[0][0] != root or _chord_mode(voiced[0][1]) != mode:
        return key
    cadences = []
    for previous, target in zip(voiced, voiced[1:]):
        source_root, quality, source = previous
        pc, tonic_quality, arrival = target
        if (pc == root and _chord_mode(tonic_quality) == mode and (source_root - root) % 12 == 7
                and quality.partition('(')[0] in ('7', '9', '11', '13') and '*3' not in quality
                and arrival['start'] - source['end'] < .5):
            cadences.append(arrival)
    if (len(cadences) < 2 or cadences[-1] is not voiced[-1][2]
            or cadences[-1]['start'] - cadences[0]['start'] < 8):
        return key
    original = _pitch(key['root'])
    # Only reconsider common ambiguities: tonic/dominant, relative or parallel keys.
    relative_major = (root + (3 if mode == 'minor' else 0)) % 12
    original_major = (original + (3 if key['mode'] == 'minor' else 0)) % 12
    if (original - root) % 12 not in (0, 5, 7) and relative_major != original_major:
        return key
    candidate = next((c for c in key['acousticCandidates']
                      if _pitch(c['root']) == root and c['mode'] == mode), None)
    if candidate is None:
        return key
    confirm = dict(candidate)
    # In keys with two conventional signatures, repeated major thirds of V7
    # favor a spelling without a double accidental on the leading tone.
    fifths = confirm['fifths']
    if mode == 'minor' and abs(fifths) >= 5:
        alternate = fifths - (12 if fifths > 0 else -12)
        dom = voiced[-2][2]['raw'].split(':')[0] + ':7/3'
        bass = spell_chord(dom, confirm).split('/')[-1]
        if '♯♯' in bass or '♭♭' in bass:
            confirm.update(fifths=alternate, root=tonic_for_fifths(alternate, mode))
    return dict(key, **confirm, cadenceCount=len(cadences))
