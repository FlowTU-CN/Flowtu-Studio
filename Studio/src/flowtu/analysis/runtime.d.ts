import type {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {StudioService} from '../../service/StudioService'
export const labels:Record<string,string>
type Trace={step:(stage:string,detail?:string,windows?:{completed:number,total:number})=>void;finish:()=>void;stop:()=>void}
export function mountTempoCalibration(service:StudioService,target:{region?:AudioRegionBoxAdapter,regions:AudioRegionBoxAdapter[]},
    panel:HTMLElement,session:{editor?:{name:string,offset:number,seek:(seconds:number)=>void,tell:(message:string)=>void,
        bind:(follow:(time:number,playing:boolean)=>void)=>void,reload:(offset:number)=>void},
        onDispose:(fn:()=>void)=>void,onHide:(fn:()=>void)=>void,canEdit:()=>boolean,trace:Trace,lock:(v:boolean)=>void,nativeHost:boolean,onApplied:()=>void,guide?:string[]}):Promise<void>
export function requestAnalysis<R>(path:string,wav:ArrayBuffer,signal:AbortSignal,trace:Trace,onData?:()=>void):Promise<R>
