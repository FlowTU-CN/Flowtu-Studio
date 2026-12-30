import {Project} from '@opendaw/studio-core'
import {Option,Terminable,DefaultObservableValue} from '@opendaw/lib-std'
import {PPQN} from '@opendaw/lib-dsp'
import {InstrumentFactories,ProjectSkeleton} from '@opendaw/studio-adapters'
import {createSimpleTimeline} from '../src/flowtu/SimpleTimeline'
import {getExplicitTimelineSelection,getTimelineSelection} from '../src/flowtu/timeline-selection'
import {timelinePosition} from '../src/flowtu/timeline-seek'
import {clipRhythm} from '../src/flowtu/StudioRhythmMarkers'
import {projectGrid} from '../src/flowtu/analysis/tempo-calibration-clicks.js'
import '../src/flowtu/simple-studio.css'

const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}
}
const p=Project.fromSkeleton(env as never,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const extent=PPQN.Bar*10
const value=(v:unknown)=>new DefaultObservableValue(v)
const range={maxUnits:extent,unitMin:0,unitMax:extent,width:1200,subscribe:()=>Terminable.Empty,moveUnitTo:()=>{}}
const snapping={unit:{name:'bar'},enabled:false,gridEnabled:false,guide:value(null),catchupAndSubscribe:(fn:()=>void)=>{fn();return Terminable.Empty},target:'grid',round:(t:number)=>Math.round(t/PPQN.Bar)*PPQN.Bar}
const service={hasProfile:true,project:p,timeline:{range,snapping,followCursor:value(false),overviewMinimum:value(0)}}
let selection={start:0,end:0},action=''
const timeline=createSimpleTimeline(service as never,{
    select:s=>{selection=s; timeline.refresh(s)},tell:msg=>{throw Error(msg)},drop(){},add(){},action:id=>{action=id}})
document.querySelector('.ft-simple')!.append(timeline.element)

function state(){
    return {selection,explicit:!!getExplicitTimelineSelection(p),selected:p.regionSelection.selected().length,
        any:!!getTimelineSelection(p),pos:timelinePosition(p),action,
        cap:!document.querySelector<HTMLElement>('.ft-st-area-cap')!.hidden,
        band:document.querySelector<HTMLElement>('.ft-st-range')?.dataset.area}
}
function insert(){
    p.editing.modify(()=>{
        const {trackBox}=p.api.createInstrument(InstrumentFactories.Vaporisateur)
        p.api.createNoteRegion({trackBox,name:'Keys',position:0,duration:PPQN.Bar*3})
    },true)
    timeline.refresh(selection)
}
Object.assign(window,{state,insert,
    clipRhythm:()=>clipRhythm(p,()=>2,8),
    clipGrid:()=>projectGrid(p,Math.round(p.tempoMap.secondsToPPQN(2)),Math.round(p.tempoMap.secondsToPPQN(10)),{first:0,bars:0}),
    followGrid:(sync:()=>void)=>p.tempoMap.subscribe(sync),
    gridTimes:()=>Array.from({length:40},(_,i)=>p.tempoMap.ppqnToSeconds(i*PPQN.Quarter)),
    undoMark:()=>p.editing.undo(),redoMark:()=>p.editing.redo(),
    record:(on:boolean)=>timeline.setRecording(undefined,on,on?selection:undefined),
    snap:()=>{snapping.gridEnabled=snapping.enabled=true}})
