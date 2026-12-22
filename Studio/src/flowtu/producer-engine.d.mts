export type ProducerPCM = readonly Float32Array[]
export type ProducerStereo = [Float32Array, Float32Array]

/** Mono or stereo post-fader PCM, aligned to the exact selection. */
export type ProducerTrack = {
    id: string
    channels: ProducerPCM
    /** Omit this layer from the dry comparison mix. */
    added?: boolean
    /** Preserve this part in the audition, bypassing even master gain and FX. */
    protected?: boolean
}
export type ProducerStep = {
    id: string
    gainDb?: number       // change relative to the input, -28 to 12 dB
    pan?: number          // -1 to 1
    mute?: boolean
    solo?: boolean
    highpassHz?: number   // 0 bypasses, otherwise up to 500 Hz
    lowDb?: number        // 145 Hz shelf, +/-9 dB
    midDb?: number        // 1.25 kHz bell, +/-9 dB
    highDb?: number       // 6.5 kHz shelf, +/-9 dB
    compress?: number     // 0 to 1
    width?: number        // side gain, 0 mono, 1 original, up to 2
    saturate?: number     // 0 to 1
    delay?: number        // tempo-synced send 0 to 1
    reverb?: number       // room send 0 to 1
    transient?: number    // -1 soften to 1 enhance
}
export type ProducerMetrics = {
    /** Sample peak, stereo RMS, crest factor and side-channel RMS, dB. */
    peakDb: number
    rmsDb: number
    crestDb: number
    sideDb: number
    correlation: number
    /** Frames crossing or touching digital full scale on either channel. */
    clipCount: number
    /** Fraction of frames in 10 ms blocks below -65 dBFS RMS. */
    silentRatio: number
    duration: number
}
export type ProducerRenderOptions = {
    sampleRate: number
    tracks: readonly ProducerTrack[]
    plan?: readonly ProducerStep[]
    master?: Omit<ProducerStep,'id'>
    /** Optional original sum, including any protected parts. */
    original?: ProducerPCM
    fadeMs?: number
    ceilingDb?: number
    bpm?: number
    returnStems?: boolean
}
export type ProducerRender = {
    /** A/B audition pair with protected parts included. */
    channels: ProducerStereo
    original: ProducerStereo
    /** Audio to print when protected tracks remain live on the timeline. */
    accompaniment: ProducerStereo
    metrics: ProducerMetrics
    before: ProducerMetrics
    /** Post-track, pre-master audio, only populated when returnStems is true. */
    stems: {id:string,channels:ProducerStereo}[]
    gainReductionDb: number
}
export function measureProducer(channels:ProducerPCM,sampleRate:number): ProducerMetrics
export function renderProducer(options:ProducerRenderOptions): ProducerRender
