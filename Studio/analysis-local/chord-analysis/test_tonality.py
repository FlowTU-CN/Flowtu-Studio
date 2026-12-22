import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from tonality import confirm_cadence, detect_tonality, _key, _spell_regions

RATE = 11025
MAJOR = ((48, 60, 64, 67), (45, 57, 60, 64), (41, 53, 57, 60),
         (43, 55, 59, 62), (48, 60, 64, 67))
MINOR = ((45, 57, 60, 64), (41, 53, 57, 60), (38, 53, 57, 62),
         (40, 56, 59, 62), (45, 57, 60, 64))


def cadence(voicings, transpose=0, seconds=1):
    time = np.arange(round(RATE * seconds)) / RATE
    audio = []
    for notes in voicings:
        chord = np.zeros_like(time)
        for note in notes:
            phase = 2 * np.pi * 440 * 2 ** ((note + transpose - 69) / 12) * time
            chord += np.sin(phase) + .2 * np.sin(2 * phase)
        audio.append(.1 * chord * np.exp(-1.5 * (time % .5)))
    return np.concatenate(audio)


class TonalityTest(unittest.TestCase):
    def test_recurrent_authentic_cadences_resolve_close_keys_and_choose_spelling(self):
        for relative, tonic, roots, mode, fifths in (
                (11, 20, ('Ab:min7', 'Eb:7(b9)'), 'minor', -7),
                (12, 3, ('Eb:maj7', 'Bb:9'), 'major', -3)):
            initial = _key(relative, .45)
            key = dict(initial, regions=[], acousticCandidates=[initial, _key(tonic, .29)])
            sequence = [roots[0], roots[1], roots[0], roots[1], roots[0]]
            events = [dict(raw=raw, start=4*i, end=4*i+4) for i, raw in enumerate(sequence)]
            with self.subTest(tonic=tonic):
                resolved = confirm_cadence(key, events)
                self.assertEqual((resolved['mode'], resolved['fifths'], resolved['cadenceCount']),
                                 (mode, fifths, 2))
                self.assertIs(confirm_cadence(key, events[2:]), key)
                self.assertIs(confirm_cadence(key, events[:-1]), key)
                unsupported = dict(key, acousticCandidates=[initial])
                self.assertIs(confirm_cadence(unsupported, events), unsupported)

    def detect(self, samples):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'clip.wav'
            sf.write(path, samples, RATE)
            return detect_tonality(path)

    def test_audio_alone_distinguishes_relative_major_and_minor(self):
        for voicings, transpose, root, mode, fifths in (
            (MAJOR, 1, 'Db', 'major', -5), (MAJOR, 4, 'E', 'major', 4),
            (MAJOR, 0, 'C', 'major', 0), (MINOR, 0, 'A', 'minor', 0),
        ):
            with self.subTest(root=root):
                key = self.detect(cadence(voicings, transpose))
                self.assertEqual((key['root'], key['mode'], key['fifths']), (root, mode, fifths))
                self.assertEqual(key['regions'], [])

    def test_insufficient_tonal_evidence(self):
        noise = .1 * np.random.default_rng(7).normal(size=6 * RATE)
        constant = cadence(((48, 60, 64, 67),) * 6)
        chromatic = cadence([(note,) for note in range(60, 72)])
        for audio in (np.zeros(2 * RATE), noise, constant, chromatic):
            self.assertIsNone(self.detect(audio))

    def test_confirmed_modulation_uses_clip_relative_boundaries(self):
        first = np.tile(cadence(MAJOR, 1, 1.5), 4)
        second = np.tile(cadence(MAJOR, 4, 1.5), 4)
        key = self.detect(np.r_[np.zeros(RATE), first, second])
        regions = key['regions']
        self.assertEqual([r['root'] for r in regions], ['Db', 'E'])
        self.assertEqual(regions[0]['start'], 0)
        self.assertEqual(regions[0]['end'], regions[1]['start'])
        self.assertAlmostEqual(regions[1]['start'], 1 + len(first) / RATE, delta=1.)
        self.assertAlmostEqual(regions[-1]['end'], 1 + (len(first) + len(second)) / RATE)

    def test_enharmonic_modulation_respects_surrounding_signature(self):
        for first, expected in ((1, 'Gb'), (11, 'F#')):
            # The six-accidental second key is also the prevailing key.
            regions = [dict(_key(first, .9), start=0, end=25), dict(_key(6, .9), start=25, end=60)]
            dominant = _spell_regions(regions)
            self.assertEqual((dominant['root'], regions[1]['root']), (expected, expected))


if __name__ == '__main__':
    unittest.main()
