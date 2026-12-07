import {createElement} from '@opendaw/lib-jsx'
import {Errors,Option,RuntimeNotifier,UUID} from '@opendaw/lib-std'
import {Files} from '@opendaw/lib-dom'
import {Project,ProjectMeta,ProjectProfile} from '@opendaw/studio-core'
import {Dialogs} from '@/ui/components/dialogs'
import type {StudioService} from './StudioService'
import {analysisEnabled} from '@/flowtu/studio-audio-analysis'
import {analysisSession,loadAnalysisCapabilities} from '@/flowtu/analysis-capabilities'
import {encodeAnalysisWav,downloadAnalysisStems,type AnalysisStem} from '@/flowtu/analysis-audio'
import {analysisWithProgress} from '@/flowtu/analysis-progress'
import {importAnalysisStems} from '@/flowtu/analysis-stems'
import {tr} from '@/flowtu/studio-language'

export namespace NeuralDemux {
    export async function explain(service:StudioService) {
        if(await RuntimeNotifier.approve({headline:'Neural Demux',
            message:tr('Upload audio to separate drums, bass, other and vocals.'),approveText:tr('Browse…'),cancelText:tr('Cancel')}))await run(service)
    }
    export async function run(service:StudioService) {
        const controller=new AbortController(),owner=analysisSession()
        let release:{terminate():void}|undefined
        try {
            const caps=await loadAnalysisCapabilities()
            const models=(['htdemucs','htdemucs-jx'] as const).filter(model=>analysisEnabled(caps,{kind:'stem_separation',model}))
            if(!models.length)throw new Error(tr('This audio analysis is not available.'))
            const files=await Files.open({types:[{description:'audio',accept:{'audio/*':['.wav','.mp3','.flac','.m4a','.ogg','.aac']}}]})
            const file=files[0];if(!file)return
            const select=document.createElement('select')
            models.forEach(model=>select.add(new window.Option(model,model)))
            await Dialogs.show({headline:'Neural Demux',content:<div><p>{tr('Upload audio to separate drums, bass, other and vocals.')}</p>{select}</div>,okText:tr('Separate'),cancelable:true})
            if(!service.hasProfile)service.projectProfileService.setValue(Option.wrap(
                new ProjectProfile(UUID.generate(),Project.new(service),ProjectMeta.init('Untitled'),Option.None)))
            const project=service.project
            const valid=()=>service.hasProfile&&service.project===project&&analysisSession()===owner
            release=service.projectProfileService.subscribe(()=>{if(!valid())controller.abort()})
            if(!valid())return
            if(caps.limits?.maxAudioBytes&&file.size>caps.limits.maxAudioBytes)throw new Error(tr('The selected audio exceeds the upload limit.'))
            const context=new AudioContext({sampleRate:44100})
            let decoded:AudioBuffer
            try{decoded=await context.decodeAudioData(await file.arrayBuffer())}finally{await context.close()}
            controller.signal.throwIfAborted()
            if(!valid())return
            const channels=Array.from({length:Math.min(2,decoded.numberOfChannels)},(_,i)=>decoded.getChannelData(i))
            const wav=await encodeAnalysisWav(channels,decoded.sampleRate,controller.signal)
            const model=select.value as typeof models[number]
            const result=await analysisWithProgress<{stems:AnalysisStem[]}>({kind:'stem_separation',model},wav,file.name,controller,valid)
            const downloads=RuntimeNotifier.progress({headline:'Neural Demux',message:tr('Importing stems…'),cancel:()=>controller.abort()})
            try {
                const stems=await downloadAnalysisStems(result,controller.signal)
                if(!valid())return
                await importAnalysisStems(service,project,stems,controller.signal,valid)
            } finally {downloads.terminate()}
        } catch(error) {
            if(!controller.signal.aborted&&!Errors.isAbort(error))RuntimeNotifier.notify({message:tr('Audio analysis failed: {0}',error instanceof Error?error.message:String(error)),icon:'Warning'})
        } finally {release?.terminate()}
    }
}
