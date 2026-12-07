import {fetchAnalysisCapabilities, analysisEnabled, type AudioAnalysisSpec, type AnalysisCapabilities} from './studio-audio-analysis'

// Never reuse account-specific availability after a login change. No tokens are
// written to logs, task journals, DOM attributes, or persisted analysis results.
export function analysisSession():string {
    try{return globalThis.localStorage?.getItem('flowtu_go_jwt')??''}catch{return ''}
}
let cached:{session:string;data:AnalysisCapabilities;expires:number}|undefined
let pending:{session:string;promise:Promise<AnalysisCapabilities>}|undefined
export function loadAnalysisCapabilities():Promise<AnalysisCapabilities> {
    const session=analysisSession()
    if(cached?.session===session&&cached.expires>Date.now())return Promise.resolve(cached.data)
    if(pending?.session===session)return pending.promise
    const promise=fetchAnalysisCapabilities().then(data=>{
        if(analysisSession()===session)cached={session,data,expires:Date.now()+30000}
        return data
    }).finally(()=>{if(pending?.promise===promise)pending=undefined})
    pending={session,promise}
    return promise
}
export function canAnalyze(spec:AudioAnalysisSpec):boolean {
    const data=cached?.session===analysisSession()?cached.data:undefined
    if(!data||cached!.expires<=Date.now())void loadAnalysisCapabilities().catch(()=>{})
    if(!data)return false
    return analysisEnabled(data,spec)
}
export function clearAnalysisCapabilities() {cached=undefined;pending=undefined}
