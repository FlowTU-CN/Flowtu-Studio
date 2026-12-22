# Studio MIDI samples

## Source and license

Frank Wen released Fluid (R3) under MIT. The notice in [Debian's source record](https://metadata.ftp-master.debian.org/changelogs/main/f/fluid-soundfont/fluid-soundfont_3.1-5.3_copyright) covers the SoundFont. The separate Debian package scripts are excluded. [This GitHub project's third-party notice](https://github.com/ellisnet/CodeBrix.Audio.Samples.FluidR3Gm/blob/main/THIRD-PARTY-NOTICES.txt) identifies the same original SF2 and author.

The repository contains 18 repacked files, 170,360,630 bytes in total. Each file contains the copyright and full MIT notice in its INFO/ICMT field. Distribute [the standalone copyright notice](../public/instruments/FluidR3-LICENSE.txt) with the files as well. The generated catalog indexes the 128 GM melodic programs on bank 0 and 31 drum presets on bank 128. Some drum program numbers are aliases or close variants.

## Playback and projects

Studio waits until a sample family is needed before loading its SF2. The new MIDI track default is the Yamaha Grand Piano preset. The piano-only family is 10,724,680 bytes. The native loader tries browser storage first and uses the same-origin instruments directory on a cache miss. A local installation includes those files. A browser that has never downloaded a pack still needs a connection to its Studio host for the first use.

The old TimGM6mb ID and file remain available for prior projects. Files used by a project are included by the native project bundle encoder. The loader uses full file IDs, with preset indices scoped to that file. Rebuilding a changed pack creates a new ID. Keep previous pack IDs resolvable if a build has shipped, particularly for projects saved without a portable archive.

Professional mode exposes the FluidR3 GM folder in the SoundFont browser. Both timelines expose manual sound changes. A MIDI file dropped directly on an existing instrument follows that instrument. New voice imports can reuse an active custom bank. Explicit synth pads, leads and manual synth choices retain their synthesizers. The Studio engine renders a subset of SF2 generators, so results can differ from other SF2 players.

## Rebuild and test

Run at the repository root using Python 3 and an archive tool with Debian package and xz support.

```sh
work=$(mktemp -d)
curl -fLsS https://deb.debian.org/debian/pool/main/f/fluid-soundfont/fluid-soundfont-gm_3.1-5.3_all.deb -o "$work/fluid.deb"
tar -xOf "$work/fluid.deb" data.tar.xz | tar -xOf - ./usr/share/sounds/sf2/FluidR3_GM.sf2 > "$work/FluidR3_GM.sf2"
python3 engine/split-fluid-r3.py "$work/FluidR3_GM.sf2"
node --test tests-flowtu/studio-sounds.test.mjs tests-flowtu/studio-analysis.test.mjs tests-flowtu/media-import.test.mjs
FLOWTU_SOUND_DEMO="$work" node --test tests-flowtu/studio-midi.test.mjs
```

The splitter checks the original SHA-256 value, preserves source PCM, rebases the sample and generator tables and repairs missing stereo links using verified adjacent left/right pairs. The test checks SF2 parsing, mapping, license inclusion, offline catalogue resolution and the original GM ID. The MIDI fixture uses Studio's WASM renderer and simulated browser storage. It verifies matching guitar PCM after a project archive round trip. The optional output directory receives two 24-second floating-point WAV files. Each contains four seconds each of piano, guitar, bass and drums followed by eight seconds of ensemble, with matched RMS for each instrument.
