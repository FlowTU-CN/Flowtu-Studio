import {AudioData, PPQN} from '@opendaw/lib-dsp'
import {SamplePeaks} from '@opendaw/lib-fusion'
import {UUID} from '@opendaw/lib-std'
import {InstrumentFactories, type Sample} from '@opendaw/studio-adapters'
import {AudioFileBox} from '@opendaw/studio-boxes'
import {AudioContentFactory, DefaultSampleLoader} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {renderAsset} from './take-audition'

type Anchor = {source:number, target:number}
const bpm = 120
const ticksPerSecond = PPQN.Quarter * bpm / 60

/** Render a generated take on a private clock. Both anchor coordinates are in seconds. */
export async function stretchReference(service:StudioService, buffer:AudioBuffer, anchors:readonly Anchor[],
                                       signal:AbortSignal):Promise<AudioBuffer> {
    signal.throwIfAborted()
    const last = anchors.at(-1)
    if (!last || anchors.length < 2 || anchors[0].source !== 0 || anchors[0].target !== 0 ||
        Math.abs(last.source - buffer.duration) > 0.5 / buffer.sampleRate) {
        throw Error('对齐锚点必须覆盖完整的参考音频。')
    }
    let previous = -1
    const warpMarkers = anchors.map(({source,target}, i) => {
        const position = Math.round(target * ticksPerSecond)
        if (!Number.isFinite(source) || (i && source <= anchors[i-1].source) ||
            !Number.isSafeInteger(position) || position <= previous) {
            throw Error('节拍锚点重叠或不按时间递增，无法对齐。')
        }
        previous = position
        return {position, seconds:source}
    })
    if (buffer.numberOfChannels !== 1 && buffer.numberOfChannels !== 2) throw Error('参考音频需要单声道或双声道。')
    if (!service.hasProfile) throw Error('工程已关闭。')
    const project = service.project
    const rate = buffer.sampleRate
    const frames = Math.round(last.target * rate)
    const duration = warpMarkers.at(-1)!.position
    // Use a fresh in-memory recording loader, so no scratch file or library entry
    // is published, even if the offline engine aborts halfway through the bounce.
    const uuid = UUID.generate()
    const sample:Sample = {uuid:UUID.toString(uuid), name:'参考创作 · 节拍对齐', bpm,
        duration:buffer.duration, sample_rate:rate, origin:'import'}
    const data = AudioData.create(rate, buffer.length, buffer.numberOfChannels)
    data.frames.forEach((channel,i) => channel.set(buffer.getChannelData(i)))
    const loader = new DefaultSampleLoader(uuid)
    loader.setLoaded(data, SamplePeaks.None, sample)
    const copy = project.copy()
    try {
        service.sampleManager.record(loader)
        let id = ''
        copy.editing.modify(() => {
            copy.timelineBox.bpm.setValue(bpm)
            copy.timelineBox.tempoTrack.enabled.setValue(false)
            const {boxGraph} = copy
            const unit = copy.api.createInstrument(InstrumentFactories.Tape, {name:sample.name})
            unit.audioUnitBox.volume.setValue(0)
            const audioFileBox = AudioFileBox.create(boxGraph, uuid, box => {
                box.fileName.setValue(sample.name)
                box.endInSeconds.setValue(sample.duration)
            })
            const region = AudioContentFactory.createSignalsmithRegion({
                boxGraph, targetTrack:unit.trackBox, sample, audioFileBox, warpMarkers, duration,
                position:0, transpose:0, disableQuantize:true
            })
            id = UUID.toString(region.address.uuid)
        })
        const audio = await renderAsset(copy,id,rate,signal,[id],{start:0,end:duration},true)
        signal.throwIfAborted()
        if (!service.hasProfile || service.project !== project) throw Error('工程已切换，已取消节拍对齐。')
        // A PPQN endpoint can be up to half a tick from the requested sample.
        if (audio.sampleRate !== rate || audio.frames.length < buffer.numberOfChannels ||
            Math.abs(audio.numberOfFrames - frames) > Math.ceil(rate / ticksPerSecond)) {
            throw Error('节拍对齐渲染长度异常。')
        }
        const output = service.audioContext.createBuffer(buffer.numberOfChannels, frames, rate)
        for (let i=0; i<output.numberOfChannels; i++) {
            output.getChannelData(i).set(audio.frames[i].subarray(0,frames))
        }
        return output
    } finally {
        try {copy.terminate()} finally {service.sampleManager.remove(uuid)}
    }
}
