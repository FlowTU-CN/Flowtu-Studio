import {MetaData, type AudioUnitBoxAdapter} from '@opendaw/studio-adapters'
import {CompressorDeviceBox, ReverbDeviceBox, RevampDeviceBox} from '@opendaw/studio-boxes'
import {EffectFactories, type Project} from '@opendaw/studio-core'
import {liteTracks} from './lite-track-edit'

/** Global channel edits only. For a partial selection print a local replacement instead. */
export type ProducerChannelStep = {
    trackId: string
    volume?: number
    panning?: number
    mute?: boolean
    solo?: boolean
    eq?: {hz:number, db:number, q?:number}
    compressor?: {threshold:number, ratio:number, attack?:number, release?:number, makeup?:number}
    reverb?: {wet:number, decay?:number}
}

const invalid = '请检查混音参数和效果器设置。'
const owner = 'flowtu:producer:fx:v1'
function limit(value: number, min: number, max: number) {
    if (!Number.isFinite(value) || value < min || value > max) throw Error(invalid)
}

export function validateProducerChannel(step: ProducerChannelStep) {
    const {volume,panning,mute,solo,eq,compressor,reverb} = step
    if ([volume,panning,mute,solo,eq,compressor,reverb].every(v => v === undefined)) throw Error(invalid)
    if (volume !== undefined) limit(volume,-96,6)
    if (panning !== undefined) limit(panning,-1,1)
    if (mute !== undefined && typeof mute !== 'boolean' ||
        solo !== undefined && typeof solo !== 'boolean') throw Error(invalid)
    if (eq !== undefined) {
        if (!eq) throw Error(invalid)
        limit(eq.hz,30,18000)
        limit(eq.db,-12,12)
        if (eq.q !== undefined) limit(eq.q,.2,10)
    }
    if (compressor !== undefined) {
        if (!compressor) throw Error(invalid)
        limit(compressor.threshold,-60,0)
        limit(compressor.ratio,1,24)
        if (compressor.attack !== undefined) limit(compressor.attack,0,100)
        if (compressor.release !== undefined) limit(compressor.release,5,1500)
        if (compressor.makeup !== undefined) limit(compressor.makeup,-12,12)
    }
    if (reverb !== undefined) {
        if (!reverb) throw Error(invalid)
        limit(reverb.wet,-60,0)
        if (reverb.decay !== undefined) limit(reverb.decay,0,.95)
    }
}

// A follow-up may update a producer-owned device only. Preserve existing user
// inserts of the same type, their bypass states, automation and custom labels.
export function writeProducerChannel(p: Project, box: AudioUnitBoxAdapter['box'], step: ProducerChannelStep) {
    const {volume,panning,mute,solo,eq,compressor,reverb} = step
    if (volume !== undefined) box.volume.setValue(volume)
    if (panning !== undefined) box.panning.setValue(panning)
    if (mute !== undefined) box.mute.setValue(mute)
    if (solo !== undefined) box.solo.setValue(solo)
    const existing = box.audioEffects.pointerHub.incoming().map(ptr=>ptr.box)
        .filter(device=>(device instanceof RevampDeviceBox || device instanceof CompressorDeviceBox ||
            device instanceof ReverbDeviceBox) && MetaData.read(device,owner)===true)
    if (eq) {
        const device = existing.find(d=>d instanceof RevampDeviceBox) ??
            p.api.insertEffect(box.audioEffects,EffectFactories.Revamp)
        if (!(device instanceof RevampDeviceBox)) throw Error(invalid)
        MetaData.store(device,true,owner)
        device.enabled.setValue(true)
        device.midBell.enabled.setValue(true)
        device.midBell.frequency.setValue(eq.hz)
        device.midBell.gain.setValue(eq.db)
        if (eq.q !== undefined) device.midBell.q.setValue(eq.q)
    }
    if (compressor) {
        const device = existing.find(d=>d instanceof CompressorDeviceBox) ??
            p.api.insertEffect(box.audioEffects,EffectFactories.Compressor)
        if (!(device instanceof CompressorDeviceBox)) throw Error(invalid)
        MetaData.store(device,true,owner)
        device.enabled.setValue(true)
        device.threshold.setValue(compressor.threshold)
        device.ratio.setValue(compressor.ratio)
        if (compressor.attack !== undefined) {
            device.autoattack.setValue(false)
            device.attack.setValue(compressor.attack)
        }
        if (compressor.release !== undefined) {
            device.autorelease.setValue(false)
            device.release.setValue(compressor.release)
        }
        device.automakeup.setValue(false)
        if (compressor.makeup !== undefined) device.makeup.setValue(compressor.makeup)
    }
    if (reverb) {
        const device = existing.find(d=>d instanceof ReverbDeviceBox) ??
            p.api.insertEffect(box.audioEffects,EffectFactories.Reverb)
        if (!(device instanceof ReverbDeviceBox)) throw Error(invalid)
        MetaData.store(device,true,owner)
        device.enabled.setValue(true)
        device.dry.setValue(0)
        device.wet.setValue(reverb.wet)
        if (reverb.decay !== undefined) device.decay.setValue(reverb.decay)
    }
}

export function applyProducerChannels(p: Project, steps: readonly ProducerChannelStep[],
    options: {valid:()=>boolean, protectedIds?:readonly string[]}) {
    if (p.isRecording() || !options.valid()) throw Error('工程或选区已变化，请核对后再创建。')
    if (!Array.isArray(steps) || !steps.length || steps.length > 128) throw Error(invalid)
    const rows = liteTracks(p)
    const protectedIds = new Set(options.protectedIds)
    const protectedUnits = new Set(rows.filter(row => protectedIds.has(row.id)).map(row=>row.unit))
    const used = new Set<AudioUnitBoxAdapter>()
    const edits = steps.map(step => {
        validateProducerChannel(step)
        const target = rows.find(row => row.id === step.trackId)
        if (!target || used.has(target.unit) || p.audioUnitFreeze.isFrozen(target.unit)) throw Error(invalid)
        // A solo on another channel could also silence a protected vocal.
        if (protectedUnits.has(target.unit) || protectedIds.size && step.solo !== undefined)
            throw Error('混音操作会影响受保护的音轨，未更改工程。')
        used.add(target.unit)
        return {unit:target.unit,step}
    })
    p.editing.modify(() => {for (const edit of edits) writeProducerChannel(p,edit.unit.box,edit.step)},true)
}
