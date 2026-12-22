import type {Project} from '@opendaw/studio-core'
import {liteTracks} from './lite-track-edit'
import {applyProducerChannels, type ProducerChannelStep} from './ProducerChannels'
import {prepareExportCopy, renderArea} from './work-area-render'

type WireStep = {track:number, control:string, value:number}
type Preview = {
    channels:[Float32Array, Float32Array]
    commit:(valid:()=>boolean)=>void
}
const stale = '工程、音轨或选区已变化，请重新回听。'
const invalid = '全轨混音参数超出可用范围。'
const rate = 48000

function bounded(n:number, min:number, max:number) {
    if (!Number.isFinite(n) || n < min || n > max) throw Error(invalid)
    return n
}

/** Resolve the one-based track numbers once, before any asynchronous work.
 * Native mixer values are absolute. The wire gain is a relative dB change. */
export function toChannelSteps(p:Project, wire:readonly WireStep[]):ProducerChannelStep[] {
    if (!Array.isArray(wire) || !wire.length) throw Error(invalid)
    const tracks = liteTracks(p)
    const steps = new Map<string, ProducerChannelStep>()
    const seen = new Set<string>()
    for (const {track,control,value} of wire) {
        if (!Number.isSafeInteger(track) || track < 1 || track > tracks.length)
            throw Error('全轨混音只能控制工程中已有的音轨。')
        const row = tracks[track-1]
        const step:ProducerChannelStep = steps.get(row.id) ?? {trackId:row.id}
        const key = track + '/' + control
        if (seen.has(key)) throw Error('同一轨道的混音参数重复，请合并后再试听。')
        seen.add(key)
        switch (control) {
            case 'gainDb':
                step.volume = bounded(row.unit.box.volume.getValue()+bounded(value,-28,12),-96,6)
                break
            case 'pan': step.panning = bounded(value,-1,1); break
            case 'mute':
            case 'solo':
                if (value !== 0 && value !== 1) throw Error(invalid)
                if (control === 'mute') step.mute = value === 1
                else step.solo = value === 1
                break
            case 'lowDb':
            case 'midDb':
            case 'highDb':
                if (step.eq) throw Error('全轨实时均衡器每次每轨支持一个频段。')
                step.eq = {hz:control==='lowDb'?145:control==='midDb'?1250:6500,db:bounded(value,-9,9),q:.82}
                break
            case 'compress': {
                const amount = bounded(value,0,1)
                step.compressor = {threshold:-12-16*amount,ratio:1/(1-.82*amount),attack:16,release:105,makeup:0}
                break
            }
            case 'reverb': {
                const amount = bounded(value,0,1)
                step.reverb = {wet:Math.max(-60,20*Math.log10(.5*amount)),decay:.3+.45*amount}
                break
            }
            default: throw Error('全轨实时混音不支持此控制项，请改用选区处理。')
        }
        steps.set(row.id,step)
    }
    return [...steps.values()]
}

/** A serialized native graph excludes the transport clock and sample buffers.
 * Check the entire graph, including FX, automation and routing, after audition.
 * The caller may discard a preview without needing to release a subscription. */
function sameGraph(p:Project, before:Uint8Array) {
    const now = new Uint8Array(p.toArrayBuffer())
    if (now.length !== before.length) return false
    for (let i=0; i<now.length; i++) if (now[i] !== before[i]) return false
    return true
}

/** Only use this for explicit whole-channel edits. The range (seconds) controls
 * what is auditioned, not the duration of an eventual live mixer change. */
export async function previewChannels(p:Project, steps:readonly ProducerChannelStep[],
    area:{start:number,end:number}, signal:AbortSignal, protectedIds:readonly string[]):Promise<Preview> {
    signal.throwIfAborted()
    if (p.isRecording()) throw Error(stale)
    if (!Number.isFinite(area.start) || !Number.isFinite(area.end) || area.start < 0 || area.end <= area.start)
        throw Error('请先选择可回听的范围。')
    const range = {start:p.tempoMap.secondsToPPQN(area.start),end:p.tempoMap.secondsToPPQN(area.end)}
    const edits = structuredClone(steps)
    const protectedTracks = [...protectedIds]
    const rows = liteTracks(p)
    if (protectedTracks.some(id=>!rows.some(row=>row.id===id))) throw Error(stale)
    const before = new Uint8Array(p.toArrayBuffer())
    const copy = p.copy()
    let used = false
    const current = () => {
        signal.throwIfAborted()
        if (used || p.isRecording() || !sameGraph(p,before)) throw Error(stale)
    }
    try {
        prepareExportCopy(copy,true)
        applyProducerChannels(copy,edits,{valid:()=>!signal.aborted,protectedIds:protectedTracks})
        const audio = await renderArea(copy,range,rate,signal,()=>{})
        current()
        const [left,right] = audio.frames
        if (!left?.length || left.length !== right?.length || !left.every(Number.isFinite) || !right.every(Number.isFinite))
            throw Error('回听音频无效，未修改混音。')
        return {
            channels:[left,right],
            commit(valid) {
                current()
                if (!valid()) throw Error(stale)
                used = true
                applyProducerChannels(p,edits,{valid:()=>!signal.aborted,protectedIds:protectedTracks})
            }
        }
    } finally {copy.terminate()}
}
