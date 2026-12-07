import {DefaultObservableValue,RuntimeNotifier} from '@opendaw/lib-std'
import {runAudioAnalysis,type AudioAnalysisSpec} from './studio-audio-analysis'
import {analysisSession,loadAnalysisCapabilities} from './analysis-capabilities'
import {tr} from './studio-language'

export async function analysisWithProgress<T>(spec:AudioAnalysisSpec,wav:ArrayBuffer,label:string,
    controller:AbortController,valid:()=>boolean=()=>true):Promise<T> {
    const session=analysisSession(),progress=new DefaultObservableValue(0)
    const dialog=RuntimeNotifier.progress({headline:tr('Audio analysis'),message:label,progress,cancel:()=>controller.abort()})
    try {
        const capabilities=await loadAnalysisCapabilities()
        return await runAudioAnalysis<T>(spec,wav,{signal:controller.signal,capabilities,valid:()=>session===analysisSession()&&valid(),
            onState:state=>{if(state.total&&state.completed!==undefined)progress.setValue(state.completed/state.total)}})
    }finally{dialog.terminate()}
}
