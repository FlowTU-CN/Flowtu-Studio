"""Spell ChordFormer's Harte labels in a detected written key; keep the raw label separately."""
from functools import lru_cache
import re

LETTERS = "CDEFGAB"
NATURAL = (0, 2, 4, 5, 7, 9, 11)
TONICS = {
    "major": "Cb Gb Db Ab Eb Bb F C G D A E B F# C#".split(),
    "minor": "Ab Eb Bb F C G D A E B F# C# G# D# A#".split(),
}
CHORD = re.compile(r"([A-G])([#b]*):([^/]+)(?:/([b#]*[1-9][0-9]*))?")
SIGN_GLYPHS = str.maketrans({"b": "♭", "#": "♯"})
DISPLAY_QUALITY = {"maj": "", "min": "m", "hdim7": "m7b5", "sus4(b7)": "7sus4"}

# Harte shorthand expansions give structural slash basses their proper letter,
# even when an enharmonic scale note exists (the third of C#7 is E#).
CHORD_MEMBERS = {
    "1": "1", "5": "1 5", "maj": "1 3 5", "min": "1 b3 5",
    "aug": "1 3 #5", "dim": "1 b3 b5", "dim7": "1 b3 b5 bb7",
    "hdim7": "1 b3 b5 b7", "sus2": "1 2 5", "sus4": "1 4 5",
    "maj6": "1 3 5 6", "min6": "1 b3 5 6", "7": "1 3 5 b7",
    "maj7": "1 3 5 7", "min7": "1 b3 5 b7", "minmaj7": "1 b3 5 7",
    "9": "1 3 5 b7 9", "maj9": "1 3 5 7 9", "min9": "1 b3 5 b7 9",
    "11": "1 3 5 b7 9 11", "min11": "1 b3 5 b7 9 11",
    "13": "1 3 5 b7 9 11 13", "maj13": "1 3 5 7 9 11 13", "min13": "1 b3 5 b7 9 11 13",
}


def tonic_for_fifths(fifths, mode):
    """ASCII tonic spelling for a standard major or minor signature (-7 through +7)."""
    if mode not in TONICS or not isinstance(fifths, int) or not -7 <= fifths <= 7:
        raise ValueError("Expected a standard major or minor key signature")
    return TONICS[mode][fifths + 7]


def _pitch(name):
    return (NATURAL[LETTERS.index(name[0])] + name.count("#") - name.count("b")) % 12


def _on_letter(letter, pitch):
    index = letter % 7
    difference = (pitch - NATURAL[index] + 6) % 12 - 6
    return LETTERS[index] + ("#" * difference if difference >= 0 else "b" * -difference)


@lru_cache(maxsize=15)
def _scale(fifths):
    order = "FCGDAEB" if fifths > 0 else "BEADGCF"
    accidental = "#" if fifths > 0 else "b"
    names = [letter + (accidental if letter in order[:abs(fifths)] else "") for letter in LETTERS]
    return {_pitch(name): name for name in names}


def _root(pitch, quality, fifths, mode, following=None):
    scale = _scale(fifths)
    if pitch in scale:
        return scale[pitch]
    tonic = tonic_for_fifths(fifths, mode)
    interval = (pitch - _pitch(tonic)) % 12
    diminished = quality.startswith(("dim", "hdim"))
    base = quality.partition("(")[0]

    if following is not None:
        target_pitch = _pitch(following[1] + following[2])
        distance = (pitch - target_pitch) % 12
        if base in ("7", "9", "11", "13", "maj", "aug") and distance == 7:
            # A secondary dominant is written a fifth above its resolution.
            target = _root(target_pitch, following[3], fifths, mode)
            return _on_letter(LETTERS.index(target[0]) + 4, pitch)
        if base in ("7", "9", "11", "13") and distance == 1:
            # A tritone substitute resolves down a minor second.
            target = _root(target_pitch, following[3], fifths, mode)
            return _on_letter(LETTERS.index(target[0]) + 1, pitch)
        if diminished and distance == 11:
            target = _root(target_pitch, following[3], fifths, mode)
            return _on_letter(LETTERS.index(target[0]) - 1, pitch)

    if diminished and (pitch + 1) % 12 in scale:
        target = scale[(pitch + 1) % 12]
        return _on_letter(LETTERS.index(target[0]) - 1, pitch)

    # Conventional borrowed degrees bII, bIII, bVI and bVII; the natural
    # sixth and raised leading tone in minor share these same letter choices.
    degree = (0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6)[interval]
    if interval == 6 and fifths < 0 and not base.startswith("min"):
        degree = 4
    name = _on_letter(LETTERS.index(tonic[0]) + degree, pitch)
    if len(name) > 2 and not (mode == "minor" and interval == 11):
        # An unconfirmed chromatic borrowing seldom needs a double accidental.
        return min((_on_letter(i, pitch) for i in range(7)),
                   key=lambda n: (len(n), "#" in n if fifths < 0 else "b" in n))
    return name


def _degree(token):
    number = int(token.lstrip("b#"))
    letter = (number - 1) % 7
    return letter, (NATURAL[letter] + token.count("#") - token.count("b")) % 12


@lru_cache(maxsize=512)
def _members(quality):
    base, _, extension = quality.partition("(")
    degrees = CHORD_MEMBERS.get(base, "").split()
    if extension:
        changes = extension.rstrip(")").split(",")
        # *n cancels only the specified interval, e.g. 7(*5,b5).
        degrees = [d for d in degrees if "*" + d not in changes]
        degrees += [d for d in changes if re.fullmatch(r"[b#]*[1-9][0-9]*", d)]
    return [_degree(d) for d in degrees]


def spell_chord(raw, key=None, next_raw=None):
    """Return a display label. Optional following chord resolves chromatic functions."""
    parsed = CHORD.fullmatch(raw)
    if not parsed:
        return raw
    letter, accidental, quality, bass = parsed.groups()
    root = letter + accidental
    pc = _pitch(root)
    fifths = key.get("fifths") if key else None
    mode = key.get("mode") if key else None
    keyed = isinstance(fifths, int) and -7 <= fifths <= 7 and mode in TONICS
    if keyed:
        following = CHORD.fullmatch(next_raw) if next_raw else None
        root = _root(pc, quality, fifths, mode, following)

    base, separator, extension = quality.partition("(")
    symbol = DISPLAY_QUALITY.get(quality)
    if symbol is None:
        symbol = DISPLAY_QUALITY.get(base, "m" + base[3:] if base.startswith("min") else base)
        symbol += separator + extension
    label = root + symbol
    if bass:
        degree, interval = _degree(bass)
        bass_pc = (pc + interval) % 12
        if keyed:
            members = [i for i, step in _members(quality) if step == interval]
            # A chord tone retains its interval name. Non-chord pedal tones
            # follow the key, even if the decoder encoded an enharmonic degree.
            if not members:
                return (label + "/" + _root(bass_pc, "", fifths, mode)).translate(SIGN_GLYPHS)
            if degree not in members:
                degree = members[0]
        label += "/" + _on_letter(LETTERS.index(root[0]) + degree, bass_pc)
    return label.translate(SIGN_GLYPHS)
