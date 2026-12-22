import {AudioData, WavFile} from '@opendaw/lib-dsp'
import {CaptureAudio, type Project} from '@opendaw/studio-core'
import type {AudioUnitBoxAdapter} from '@opendaw/studio-adapters'
import type {Choice} from './simple-timeline-popover'
import {tr} from './studio-language'

/** The same input preference used by the professional track header. No microphone activation. */
function recordingInput(project:Project, unit:AudioUnitBoxAdapter) {
    if (!unit.box.isAttached() || project.audioUnitFreeze.isFrozen(unit)) return
    const input=project.captureDevices.get(unit.uuid).unwrapOrUndefined()
    return input instanceof CaptureAudio ? input : undefined
}

export function recordingChoices(project:Project, unit:AudioUnitBoxAdapter):Choice[] {
    if (typeof window!=='undefined' && (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia)) return []
    const input=recordingInput(project, unit)
    if (!input) return []
    const selected=input.requestChannels.unwrapOrUndefined()
    return ([2,1] as const).map((channels):Choice=>{
        const label=tr('Recording input')+' · '+tr(channels===1 ? 'Mono' : 'Stereo')
        const choose=()=>{
            if (project.engine.isRecording.getValue() || recordingInput(project,unit)!==input ||
                input.requestChannels.unwrapOrUndefined()===channels) return
            project.editing.modify(()=>{input.requestChannels=channels},true)
        }
        return [label, project.engine.isRecording.getValue() ? undefined : choose, selected===channels ? '✓' : '']
    })
}

export function requestedChannels(project:Project, unit?:AudioUnitBoxAdapter, selectedForPunch=false) {
    if (!unit) return
    const input=recordingInput(project,unit)
    return input&&(selectedForPunch||input.armed.getValue()) ? input.requestChannels.unwrapOrUndefined() : undefined
}

/** A browser may encode a nominal mono input into a two-channel container. */
export async function monoTake(context:BaseAudioContext, file:File):Promise<File> {
    const audio=await context.decodeAudioData(await file.arrayBuffer())
    if (audio.numberOfChannels===1) return file
    const folded=AudioData.create(audio.sampleRate,audio.length,1)
    const left=audio.getChannelData(0), right=audio.getChannelData(1), out=folded.frames[0]
    for (let i=0;i<out.length;i++) out[i]=(left[i]+right[i])*.5
    return new File([WavFile.encodeFloats(folded)],file.name.replace(/\.[^.]+$/,'.wav'),{type:'audio/wav'})
}
