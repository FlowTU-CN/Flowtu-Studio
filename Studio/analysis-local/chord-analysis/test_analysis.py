import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from analyze import alternate_signature, label_segments, mono_and_silence, recognize
from chord_spelling import spell_chord


class ChordAnalysisTest(unittest.TestCase):
    def test_harte_slash_is_relative_to_root_and_spelled_diatonically(self):
        for source, expected in {
                "C:maj/3": "C/E", "Eb:maj/5": "E♭/B♭", "F#:min/b3": "F♯m/A",
                "G:sus4(b7)": "G7sus4", "B:hdim7": "Bm7♭5", "Ab:maj7": "A♭maj7",
                "D:maj/b7": "D/C", "C:maj7(#11)": "Cmaj7(♯11)",
                "G:7(b9,b13)/3": "G7(♭9,♭13)/B", "F#:min11": "F♯m11", "N": "N"}.items():
            with self.subTest(source=source):
                self.assertEqual(spell_chord(source), expected)

    def test_enharmonic_choice_and_modulation_keep_original_intervals(self):
        flat_key = {"root": "Db", "mode": "major", "fifths": -5}
        sharp_key = {"root": "E", "mode": "major", "fifths": 4}
        alternate = alternate_signature(flat_key)
        self.assertEqual(alternate, {"root": "C#", "mode": "major", "fifths": 7})
        raw = "C#:maj/3"
        chords = [{"start": 0, "end": 3, "raw": raw}]
        label_segments(chords, {**flat_key, "alternate": alternate})
        self.assertEqual((chords[0]["label"], chords[0]["alternateLabel"]), ("D♭/F", "C♯/E♯"))
        regions = [dict(flat_key, start=0, end=3.2), dict(sharp_key, start=3.2, end=8)]
        chords = [{"start": 1, "end": 3, "raw": "Ab:min"}, {"start": 3, "end": 5, "raw": "Ab:min"}]
        key = {**flat_key, "regions": regions}
        self.assertIsNone(alternate_signature(key))
        label_segments(chords, key)
        self.assertEqual([(ch["start"], ch["end"], ch["label"]) for ch in chords],
                         [(1, 3, "A♭m"), (3, 5, "G♯m")])

    def test_out_of_phase_stereo_is_audible_and_keeps_leading_silence(self):
        rate = 8000
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "stereo.wav"
            mono = Path(tmp) / "mono.wav"
            signal = np.tile([.4, -.4], 4000)
            signal[:2000] = 0
            sf.write(source, np.column_stack([signal, -signal]), rate, subtype="FLOAT")
            duration, quiet = mono_and_silence(source, mono)
            self.assertEqual((duration, quiet), (1., [(0., .25)]))
            self.assertGreater(np.max(np.abs(sf.read(mono)[0])), .39)

    @unittest.skipUnless((Path.home() / ".config/flowtu-workbench/analysis/chord-analysis/chordformer/flowtu_network.py").is_file(),
                         "Install the local ChordFormer model for this integration test.")
    def test_official_weights_and_db_features_recognize_tonal_audio(self):
        # Raw magnitude CQT (the older network's input) incorrectly decodes this as N.
        rate = 22050
        t = np.arange(2 * rate) / rate
        chords = []
        for pitches in ((48, 60, 64, 67), (43, 55, 59, 62, 65)):
            signal = np.zeros(len(t))
            for pitch in pitches:
                frequency = 440 * 2 ** ((pitch - 69) / 12)
                for harmonic in (1, 2, 3, 4):
                    signal += np.sin(2 * np.pi * frequency * harmonic * t) / harmonic ** 1.5
            chords.append(signal * np.exp(-1.5 * (t % .5)))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "progression.wav"
            signal = np.concatenate(chords)
            sf.write(path, signal * (.7 / np.max(np.abs(signal))), rate)
            result = recognize(path)
        self.assertIn("ChordFormer Full", result["detector"])
        labels = [next(item["label"] for item in result["chords"] if item["start"] <= time < item["end"])
                  for time in (1, 3)]
        self.assertEqual(labels, ["C", "G7"])

    def test_silence_returns_full_unvoiced_interval(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "empty.wav"
            sf.write(path, np.zeros(4000), 8000)
            result = recognize(path)
            self.assertIsNone(result["tonality"])
            self.assertEqual(result["chords"], [{"start": 0., "end": .5, "label": "N", "raw": "N"}])


if __name__ == "__main__":
    unittest.main()
