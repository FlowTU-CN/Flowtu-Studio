import unittest

import numpy as np

from analyze import coalesce_subdivisions, meter_map, tempo_map


class CalibrationMapsTest(unittest.TestCase):
    def test_sudden_eighth_note_reading_keeps_existing_pulse(self):
        # The attack at 16 s is the first of a double-time passage. The detection
        # grid and its suggested tempo must both maintain the previous pulse.
        observed = np.r_[np.arange(0, 16, .5), np.arange(16, 24, .25)]
        beats, downs, changed = coalesce_subdivisions(observed, np.arange(0, 24, 2.))
        self.assertTrue(changed)
        np.testing.assert_allclose(beats, np.arange(0, 24, .5))
        np.testing.assert_allclose(downs, np.arange(0, 24, 2.))
        self.assertEqual(tempo_map(beats, []), [{'time': 0, 'bpm': 120.}])

    def test_true_tempo_and_meter_change_remain(self):
        periods = np.r_[[60/116]*24, [60/92]*21]
        beats = np.r_[.16, .16+np.cumsum(periods)]
        down = beats[np.r_[0:24:4,24:46:3]]
        chosen, downs, _ = coalesce_subdivisions(beats, down)
        meter = meter_map(chosen, downs, np.zeros(6000), .005)
        self.assertEqual([m['numerator'] for m in meter], [4, 3])
        self.assertAlmostEqual(meter[1]['time'], beats[24], places=4)
        self.assertEqual([t['bpm'] for t in tempo_map(chosen, meter)], [116, 92])

    def test_single_bad_bar_does_not_create_meter_change(self):
        beats = np.arange(50)*.5
        down = beats[[0,4,8,12,16,19,23,27,31]]
        meters = meter_map(beats, down, np.zeros(4500), .005)
        self.assertEqual([m['numerator'] for m in meters], [4])

    def test_compound_pulse_counts_dotted_quarters(self):
        beats = .1 + np.arange(24)*.75
        env = np.zeros(4000)
        for i, beat in enumerate(beats):
            for phase, level in [(0, 1 if i % 2 == 0 else .45), (.25, .07), (.5, .07)]:
                env[round((beat + phase)/.005)] = level
        meter = meter_map(beats, beats[::2], env, .005)
        self.assertEqual([(m['numerator'], m['denominator'], m['beatQuarters']) for m in meter],
                         [(6, 8, 1.5)])
        self.assertEqual(tempo_map(beats, meter), [{'time': 0, 'bpm': 120.}])

    def test_gradual_acceleration_creates_more_than_one_speed(self):
        beats = np.r_[0, np.cumsum(60/np.linspace(100,145,125))]
        speeds = [p['bpm'] for p in tempo_map(beats, [])]
        self.assertGreaterEqual(len(speeds), 3)
        self.assertTrue(all(a < b for a,b in zip(speeds, speeds[1:])))


if __name__ == '__main__':
    unittest.main()
