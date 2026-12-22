# Offline voice check

The unmodified browser runtime files `audio_bundle.js`, `wasm/audio_wasm_internal.js`
and `wasm/audio_wasm_internal.wasm` come from
[@mediapipe/tasks-audio 1.5.0](https://www.npmjs.com/package/@mediapipe/tasks-audio/v/1.5.0).
The package's [Apache License 2.0](LICENSE) and [third-party notices](NOTICE) are included.

[Google's YAMNet model, float32 revision 1](https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite)
is distributed unchanged as `yamnet.tflite`. Its embedded metadata specifies Apache License 2.0.
The model contains the class list `yamnet_label_list.txt`.
The SHA-256 checksum is `4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf`.

The FlowTU worker reads the scripts, WASM and model from this site's static directory.
Audio samples stay inside the browser. The worker blocks external metrics requests.
Classification samples up to 14 windows and may miss brief or quiet vocals.
