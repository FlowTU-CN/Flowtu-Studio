import unittest

from chord_spelling import spell_chord, tonic_for_fifths


def key(fifths, mode="major"):
    return {"fifths": fifths, "mode": mode, "root": tonic_for_fifths(fifths, mode)}


class ChordSpellingTest(unittest.TestCase):
    def test_same_mix_reads_as_either_written_signature(self):
        csharp, dflat = key(7), key(-5)
        for raw in ("Db:maj7(#11)/3", "C#:maj7(#11)/3"):
            self.assertEqual(spell_chord(raw, csharp), "C♯maj7(♯11)/E♯")
            self.assertEqual(spell_chord(raw, dflat), "D♭maj7(♯11)/F")
        for raw in ("F#:maj/3", "Gb:maj/3"):
            self.assertEqual(spell_chord(raw, key(6)), "F♯/A♯")
            self.assertEqual(spell_chord(raw, key(-6)), "G♭/B♭")
        self.assertEqual(spell_chord("B:maj", key(-6)), "C♭")
        self.assertEqual(spell_chord("F:dim", key(6)), "E♯dim")

    def test_minor_and_chromatic_resolutions(self):
        self.assertEqual(spell_chord("Ab:dim7", key(0, "minor")), "G♯dim7")
        self.assertEqual(spell_chord("C#:dim7", key(-3, "minor")), "C♯dim7")
        self.assertEqual(spell_chord("D:dim7", key(6, "minor")), "C♯♯dim7")
        self.assertEqual(spell_chord("F#:7", key(0), "F:maj"), "G♭7")
        self.assertEqual(spell_chord("Gb:7", key(0), "B:min"), "F♯7")
        self.assertEqual(spell_chord("C#:7(b9)/b7", key(0), "C:maj"), "D♭7(♭9)/C♭")
        self.assertEqual(spell_chord("Bb:maj", key(2)), "B♭")
        self.assertEqual(spell_chord("Ab:dim/7", key(0, "minor")), "G♯dim/G")

    def test_slashes_and_extensions(self):
        self.assertEqual(spell_chord("Db:7/3", key(4)), "C♯7/E♯")
        self.assertEqual(spell_chord("C#:7/b4", key(4)), "C♯7/E♯")
        self.assertEqual(spell_chord("C:maj7/#4", key(-6)), "Cmaj7/G♭")
        self.assertEqual(spell_chord("C:maj7/b5", key(-6)), "Cmaj7/G♭")
        self.assertEqual(spell_chord("C:maj7(#11)/b5", key(0)), "Cmaj7(♯11)/F♯")
        self.assertEqual(spell_chord("G:7(b9,#9)", key(0)), "G7(♭9,♯9)")
        self.assertEqual(spell_chord("A:min7(*b3,*5)", key(0)), "Am7(*♭3,*5)")
        self.assertEqual(spell_chord("C:(1,b3,*5)", key(0)), "C(1,♭3,*5)")

    def test_unknown_key_and_unpitched_labels(self):
        for raw in ("N", "X"):
            self.assertEqual(spell_chord(raw, key(0)), raw)
        self.assertEqual(spell_chord("C:maj/3"), "C/E")
        self.assertEqual(spell_chord("Gb:min11/5"), "G♭m11/D♭")
        self.assertEqual(spell_chord("F#:hdim7"), "F♯m7♭5")
        self.assertEqual(spell_chord("D:sus4(b7)"), "D7sus4")
        self.assertEqual(spell_chord("not-a-chord", key(0)), "not-a-chord")

    def test_tonics_for_standard_signatures(self):
        self.assertEqual(tonic_for_fifths(0, "minor"), "A")
        self.assertEqual(tonic_for_fifths(-7, "major"), "Cb")
        self.assertEqual(tonic_for_fifths(7, "minor"), "A#")
        with self.assertRaises(ValueError):
            tonic_for_fifths(8, "major")


if __name__ == "__main__":
    unittest.main()
