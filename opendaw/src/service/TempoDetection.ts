import {Errors,RuntimeNotifier,type Nullable} from '@opendaw/lib-std'
import {encodeAnalysisWav} from '@/flowtu/analysis-audio'
import {analysisWithProgress} from '@/flowtu/analysis-progress'
import {tr} from '@/flowtu/studio-language'
import {analysisSession} from '@/flowtu/analysis-capabilities'

export namespace TempoDetection {
    export async function runOne(audio:Float32Array,sampleRate:number,sampleName:string,
        valid:()=>boolean=()=>true):Promise<Nullable<number>> {
        const controller=new AbortController(),owner=analysisSession()
        const contextValid=()=>valid()&&owner===analysisSession()
        try {
            const wav=await encodeAnalysisWav([audio],sampleRate,controller.signal)
            if(!contextValid())return null
            const result=await analysisWithProgress<{bpm:number|null}>({kind:'bpm_detection'},wav,sampleName,controller,contextValid)
            if(!contextValid())return null
            if(!Number.isFinite(result?.bpm)||result.bpm===null||result.bpm<=0)throw new Error(tr('No tempo was detected.'))
            return result.bpm
        } catch(error) {
            if(!controller.signal.aborted&&!Errors.isAbort(error))RuntimeNotifier.notify({message:tr('Audio analysis failed: {0}',error instanceof Error?error.message:String(error)),icon:'Warning'})
            return null
        }
    }
}
