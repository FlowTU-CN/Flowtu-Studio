// One classic worker per check. The vendor bundle and the model stay out of the editor.
const base = new URL('.', self.location.href)
const wasm = new URL('wasm/audio_wasm_internal.wasm', base).href
const model = new URL('yamnet.tflite', base).href
const readAsset = self.fetch.bind(self)
// MediaPipe includes an optional usage metrics client. This worker allows only
// local model/WASM reads, including during classifier shutdown.
self.fetch = async (input, init) => {
    const url = new URL(input.url ?? input, base).href
    if ((url !== wasm && url !== model) || (init?.method ?? input.method ?? 'GET') !== 'GET') {
        throw new TypeError('Only local classifier assets are enabled')
    }
    return readAsset(url, {credentials:'omit', redirect:'error', signal:init?.signal})
}

function mono([left, right], rate) {
    const pcm = new Float32Array(Math.max(left.length, Math.ceil(rate * .96)))
    let a = 0, b = 0, sum = 0
    for (let i = 0; i < left.length; i++) {
        const l = left[i], r = right ? right[i] : l
        pcm[i] = (l + r) * .5
        a += l*l
        b += r*r
        sum += pcm[i]*pcm[i]
    }
    const energy = Math.max(a,b)
    if (!(energy / left.length > 4e-8) || !Number.isFinite(energy)) return
    // Avoid cancelling a phase-inverted stereo pair. Short clips are zero-padded
    // to one YAMNet frame, but an incomplete frame cannot certify an instrumental.
    if (sum < energy * .08) pcm.set(a >= b ? left : right)
    return pcm
}

function classify(classifier, windows, rate) {
    let frames = 0, music = 0, speech = 0, singing = 0, peak = 0, peakSinging = 0
    for (const pcm of windows) {
        // MediaPipe pads a trailing partial frame. A few milliseconds followed
        // by silence can have a high Speech score despite containing no words.
        const count = Math.max(1,Math.round(pcm.length / (.96 * rate)))
        for (const result of classifier.classify(pcm,rate).slice(0,count)) {
            let words = 0, melody = 0, backing = 0
            // Indices refer to the bundled model's yamnet_label_list.txt.
            for (const {index,score} of result.classifications[0].categories) {
                if (index >= 0 && index <= 12) words = Math.max(words,score)
                if ((index >= 24 && index <= 32) || index === 249 || index === 250) melody = Math.max(melody,score)
                if (index === 132) backing = score
            }
            frames++
            peak = Math.max(peak,words,melody)
            peakSinging = Math.max(peakSinging,melody)
            if (backing >= .3) music++
            if (words >= .11) speech++
            if (melody >= .011) singing++
        }
    }
    // In a mix, YAMNet often gives most of the score to Music. Require repeated
    // evidence for quiet singing, rather than deciding on one weak guitar attack.
    if (peak >= .35 || speech >= 2 || (singing >= 2 && peakSinging >= .055) ||
        (singing >= 4 && (peakSinging >= .019 || singing >= frames / 2))) return 'vocals'
    if (frames >= 2 && music >= frames / 2 && peak < .08 && singing < 3 && singing <= frames * .1) return 'instrumental'
    return 'unknown'
}

self.onmessage = async ({data:{windows,rate}}) => {
    let classifier, result = 'unknown'
    try {
        const clips = windows.map(channels => mono(channels,rate)).filter(Boolean)
        if (clips.length) {
            importScripts(new URL('audio_bundle.js',base).href)
            const files = await self.Audio.FilesetResolver.forAudioTasks(new URL('wasm',base).href)
            classifier = await self.Audio.AudioClassifier.createFromModelPath(files,model)
            result = classify(classifier,clips,rate)
        }
    } catch {
        // Offline cache misses and unsupported engines yield no prediction.
    } finally {
        try { classifier?.close() } finally { self.postMessage(result) }
    }
}
