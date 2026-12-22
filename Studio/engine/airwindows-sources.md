# FlowTU Airwindows DSP

The stereo processors in `airwindows-dsp.mjs` adapt the 32-bit WinVST `processReplacing` methods from [Airwindows revision 2b01569](https://github.com/airwindows/airwindows/commit/2b01569fde968f0ff7cd6c8caa0cbb5bea7eff89). The WinVST source files carry copyright (c) 2016 airwindows. The repository [MIT license](https://github.com/airwindows/airwindows/blob/2b01569fde968f0ff7cd6c8caa0cbb5bea7eff89/LICENSE) carries copyright (c) 2018 Chris Johnson. Include [the license text](./airwindows-LICENSE.txt) and both notices with distributions of these processors.

| Processor | Upstream parameters in order | FlowTU additions | Default normalized DSP vector |
| --- | --- | --- | --- |
| [DeBess](https://github.com/airwindows/airwindows/tree/2b01569fde968f0ff7cd6c8caa0cbb5bea7eff89/plugins/WinVST/DeBess) | Intense, Sharp, Depth, Filter, Sense | Input, Output, Mix | 0, 0.5, 0.5, 0.5, 0, 0.5, 0.5, 1 |
| [ToTape6](https://github.com/airwindows/airwindows/tree/2b01569fde968f0ff7cd6c8caa0cbb5bea7eff89/plugins/WinVST/ToTape6) | Input, Soften, Head B, Flutter, Output, Dry/Wet | — | 0.5, 0.5, 0.5, 0.5, 0.5, 1 |
| [ClipOnly2](https://github.com/airwindows/airwindows/tree/2b01569fde968f0ff7cd6c8caa0cbb5bea7eff89/plugins/WinVST/ClipOnly2) | None | Input, Output, Mix | 0.5, 0.5, 1 |

The DSP uses normalized values in [0, 1]. Input and Output convert to dB via `24 * (x - 0.5)`. Mix scales linearly from fully dry to fully wet. In DeBess lower Depth permits stronger gain reduction. Sense above 0.49999 auditions the removed signal. Intense at 0 leaves the de-esser idle.

## Host behavior

- Each insert owns one processor instance. `process(left, right, offset, length, params)` changes exactly the supplied range in two Float32 channel buffers in place. `reset()` clears all channel state, oscillator history, random seeds and smoothing.
- The first parameter block applies immediately. Changes to input gain, output gain, mix, Sense and Flutter ramp for 5 ms across block boundaries. The extra FlowTU gain controls affect only the wet signal. The ClipOnly2 dry branch follows the original one-sample latency at all rates.
- DeBess and ToTape6 retain the upstream xorshift dither and denormal handling. Deterministic seeds 0x12345678 and 0x87654321 keep offline and live renders reproducible when they begin from identical state. ClipOnly2 retains its clean undithered path.
- ToTape6 grows the delay buffer above the original 500 samples when needed for high sample rates. Its one-pole coefficient is limited to 1.999 to avoid instability on low-rate sources. Nonfinite inputs are replaced with silence.

## Verification

`node --test tests-flowtu/airwindows-dsp.test.mjs` checks offline WinVST reference probes, every exposed control, block boundaries, reset, clipping latency, gain smoothing and signal stability.

For the complete native comparison, obtain the above revision of Airwindows and point the optional test at its WinVST directory.

```sh
AIRWINDOWS_WINVST=/path/to/airwindows/plugins/WinVST node --test tests-flowtu/airwindows-dsp.test.mjs
```

This optional test compiles the upstream constructors and processing functions locally with a C++17 compiler. It supplies the same initial dither seeds and sample rate as the JavaScript port. It compares a single native render against 128-frame JavaScript blocks for seven static parameter sets at 44.1, 48 and 96 kHz. The source signal contains deterministic noise, zeros and overloads. The initial Apple Clang 21 comparison covered 2,752,512 individual channel samples with a maximum absolute difference of 7.28 × 10⁻¹². Automation and added controls are tested separately.
