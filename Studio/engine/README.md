# Flowtu audio regions

The browser AudioWorklet and the offline WAV worker both load `wasm/engine.wasm`. This build adds sine fade-in and cosine fade-out as optional region fields 5 and 6 within Fading. False is the default for existing projects. The interface keeps the ordinary slope parameters intact, including when switching back to a custom bend.

Audio regions bind only to the final track of a transaction, including moves to crossfade lanes during a stretch. Live changes to the read offset or play mode reset just the affected active cursor. The processor bridges the output at this edit without changing the stored fades or restarting playback.

Run `node --test tests-flowtu/stretch-live.test.mjs tests-flowtu/realtime-master.test.mjs` in the Studio workspace to exercise the real processor across edits, replay and undo.

## Airwindows inserts

Both workers use the built-ins in [airwindows-dsp.mjs](airwindows-dsp.mjs). The [porting notes](airwindows-sources.md) pin the source, defaults, unit conventions and license. Each device stores an inert tag and its automatable fields. No code is compiled from project files for these effects. The native bridge recognizes an entire bank of reserved parameter indices. Keep the wire layout in `src/flowtu/airwindows-spec.mjs` stable across versions.

Run `node --test tests-flowtu/airwindows-dsp.test.mjs tests-flowtu/work-area-render.test.mjs tests-flowtu/import-community-template.test.mjs tests-flowtu/collab-project.test.mjs` to verify the processors, real engine, independent saves and collaboration. The browser checks are in `scripts/verify-airwindows-ui.mjs`.

## Rebuild the native module

Use the [openDAW source at b78d6b0](https://github.com/andremichelle/openDAW/tree/b78d6b0df53bc563010808a01789dd0a98b7a459) published for `@opendaw/studio-core-wasm@0.0.22`. From that checkout, set `FLOWTU_ENGINE_DIR` to the absolute path to this directory and run:

```sh
git apply "$FLOWTU_ENGINE_DIR/equal-power.patch"
git apply "$FLOWTU_ENGINE_DIR/audio-region-ownership.patch"
git apply "$FLOWTU_ENGINE_DIR/live-source-edit.patch"
rustup toolchain install 1.92.0 --profile minimal --target wasm32-unknown-unknown
cd crates
RUSTFLAGS="-C target-feature=+simd128" cargo +1.92.0 rustc --locked \
  -p engine --release --target wasm32-unknown-unknown -- \
  -C link-arg=--import-memory -C link-arg=--import-table -C link-arg=--no-check-features
cp target/wasm32-unknown-unknown/release/engine.wasm "$FLOWTU_ENGINE_DIR/engine.wasm"
```

The Vite configuration copies this module and the pinned package’s matching plugins into the same directory for development and production. The upstream AGPL license is included at `../LICENSE`.
