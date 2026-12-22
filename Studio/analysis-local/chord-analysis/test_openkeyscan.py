import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from openkeyscan import CAMELOT_TO_KEY, MODEL_DIR, key_probabilities


class OpenKeyScanTest(unittest.TestCase):
    def test_all_camelot_classes_keep_tonic_and_mode(self):
        # First twelve are minor (1A..12A), then major (1B..12B), each moving by fifths.
        expected = [12 + (8 + 7*i) % 12 for i in range(12)] + [(11 + 7*i) % 12 for i in range(12)]
        self.assertEqual(CAMELOT_TO_KEY.tolist(), expected)

    @unittest.skipUnless((MODEL_DIR / 'openkeyscan3.pt').exists(), 'Install the pinned OpenKeyScan checkpoint.')
    def test_short_clips_match_official_cpu_inference(self):
        # Golden outputs from unmodified upstream preprocess_audio + KeyNet.forward on this exact PCM.
        # Each short duration exercises a different padding/pooling boundary.
        rate = 22050
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'input.wav'
            for seconds, winner, peak in ((2, 19, .09183438), (3, 12, .10001874), (5, 3, .60596764)):
                with self.subTest(seconds=seconds):
                    t = np.arange(rate * seconds) / rate
                    triad = np.zeros_like(t)
                    for midi in (51, 63, 67, 70):
                        phase = 2 * np.pi * 440 * 2**((midi - 69)/12) * t
                        triad += np.sin(phase) + .3 * np.sin(2 * phase)
                    sf.write(path, triad * (.13 * np.exp(-(t % .5) * 2)), rate)
                    scores = key_probabilities(path)
                    self.assertEqual(scores.shape, (24,))
                    self.assertEqual(int(scores.argmax()), winner)
                    self.assertAlmostEqual(scores[winner], peak, delta=.001)
            self.assertIsNone(key_probabilities(path, end=1.99))
            sf.write(path, np.zeros(3 * rate), rate)
            self.assertIsNone(key_probabilities(path))
