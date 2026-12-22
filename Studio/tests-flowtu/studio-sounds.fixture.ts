import {writeFileSync,readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {AudioData,PPQN,WavFile} from '@opendaw/lib-dsp'
import {Option,Progress,UUID} from '@opendaw/lib-std'
import {ProjectSkeleton} from '@opendaw/studio-adapters'
import {Project,ProjectMeta,ProjectProfile,ProjectBundle,SoundfontStorage,Workers,type ProjectEnv} from '@opendaw/studio-core'
import {createSampledInstrument,applySampledInstrument} from '../src/flowtu/StudioInstruments'
import {instrumentPreset,legacyGM} from '../src/flowtu/StudioSoundfonts'
import {encodeStudioBundle} from '../src/flowtu/retained-preset-resources'
import {renderAsset} from '../src/flowtu/take-audition'

const Q=PPQN.Quarter
const parts=[
    {program:0,isDrum:false,legacy:126,level:1},
    {program:25,isDrum:false,legacy:101,level:.82},
    {program:33,isDrum:false,legacy:93,level:.88},
    {program:0,isDrum:true,legacy:8,level:.70}
]

function phrase(part:number){
    const notes:{position:number;duration:number;pitch:number;velocity:number}[]=[]
    const play=(beat:number,pitch:number,beats:number,v:number)=>notes.push({
        position:Math.round(beat*Q),duration:Math.round(beats*Q),pitch,velocity:v/127})
    for (const [i,chord] of [[48,55,59,64,67],[45,52,55,60,64],[41,48,52,57,60],[43,50,53,59,62]].entries()){
        const t=i*4
        if(part===0) {
            chord.forEach((p,k)=>play(t+k*.021,p,1.66,69+k*4))
            play(t+1.75,chord[4]+2,.42,72)
            play(t+2.52,chord[4],.65,85)
            play(t+3.25,chord[3],.44,59)
        } else if(part===1) {
            ;[0,2,3,4,2,4,3,2].forEach((k,j)=>play(t+j*.5+(j%2?.036:0),chord[k]+12,.93,[91,57,73,67,84,64,69,58][j]))
        } else if(part===2){
            play(t,chord[0]-12,1.27,89)
            play(t+1.52,chord[0]-5,.38,68)
            play(t+2,chord[0],.62,82)
            play(t+3.04,chord[0]-5,.6,76)
        } else {
            for(let beat=0;beat<4;beat++){
                play(t+beat,beat%2?38:36,.37,beat%2?98:110)
                play(t+beat,42,.23,68)
                play(t+beat+.526,beat===3?46:42,.34,beat===3?59:45)
            }
            play(t+1.525,36,.37,82)
            play(t+2.776,38,.18,37)
        }
    }
    return notes
}

export async function checkStudioSounds(env:ProjectEnv,root:string,output:string|undefined,loadFonts:Map<string,unknown>,parser:any){
    const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const steel=instrumentPreset(parts[1])
    const name='Guitar test'
    const {unit,id}=p.editing.modify(()=>{
        p.api.setBpm(120)
        const {audioUnitBox:unit,trackBox}=createSampledInstrument(p,undefined,name)
        const owner=p.api.createNoteRegion({trackBox,name,position:0,duration:Q*16})
        for(const note of phrase(1))p.api.createNoteEvent({owner,...note})
        return {unit,id:UUID.toString(owner.address.uuid)}
    },true).unwrap()
    p.editing.modify(()=>applySampledInstrument(p,unit,steel),true)
    const fileId=()=>UUID.toString((unit.input.pointerHub.incoming()[0].box as any).file.targetAddress.unwrap().uuid)
    assert.equal(fileId(),steel.font.uuid)
    p.editing.undo()
    assert.equal(fileId(),instrumentPreset(parts[0]).font.uuid)
    p.editing.redo()
    assert.equal(fileId(),steel.font.uuid)
    const render=(project:Project)=>renderAsset(project,id,48000,AbortSignal.timeout(16000))
    const pcm=await render(p)
    assert.ok(pcm.frames[0].some(x=>Math.abs(x)>.002))
    const dir=SoundfontStorage.Folder+'/'+steel.font.uuid+'/'
    const files=new Map([[dir+'soundfont.sf2',new Uint8Array(readFileSync(join(root,'public',steel.font.url)))],
        [dir+'meta.json',new TextEncoder().encode(JSON.stringify(steel.font))]])
    const descriptor=Object.getOwnPropertyDescriptor(Workers,'Opfs')!
    Object.defineProperty(Workers,'Opfs',{configurable:true,get:()=>({
        read:async(path:string)=>{assert.ok(files.has(path),path);return files.get(path)},
        write:async(path:string,data:Uint8Array)=>files.set(path,data)
    })})
    try{
        const profile=new ProjectProfile(UUID.generate(),p,ProjectMeta.init('Guitar'),Option.None)
        const archive=await encodeStudioBundle(profile,Progress.Empty)
        files.clear()
        loadFonts.clear()
        const restored=await ProjectBundle.decode(env,archive)
        assert.equal(files.size,2)
        assert.deepEqual(files.get(dir+'soundfont.sf2'),new Uint8Array(readFileSync(join(root,'public',steel.font.url))))
        loadFonts.set(steel.font.uuid,new parser(files.get(dir+'soundfont.sf2')))
        const other=await render(restored.project)
        assert.ok(other.frames.every((c,i)=>c.every((v,j)=>v===pcm.frames[i][j])),'portable SF2 must render identically')
        restored.project.terminate()
    } finally {Object.defineProperty(Workers,'Opfs',descriptor)}
    p.terminate()
    if(!output)return
    mkdirSync(output,{recursive:true})
    for(const old of [true,false]){
        const demo=AudioData.create(48000,24*48000,2)
        for(const [i,part] of parts.entries()){
            const song=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
            const patch=instrumentPreset(part)
            const clip=song.editing.modify(()=>{
                song.api.setBpm(120)
                const {trackBox}=createSampledInstrument(song,old?{...patch,font:legacyGM,index:part.legacy}:patch)
                const owner=song.api.createNoteRegion({trackBox,position:0,duration:Q*16,name:patch.name})
                for(const note of phrase(i))song.api.createNoteEvent({owner,...note})
                return UUID.toString(owner.address.uuid)
            },true).unwrap()
            const audio=await renderAsset(song,clip,48000,AbortSignal.timeout(16000))
            const rms=Math.sqrt(audio.frames.reduce((n,ch)=>n+ch.reduce((m,v)=>m+v*v,0),0)/(2*audio.numberOfFrames))
            assert.ok(Number.isFinite(rms)&&rms>.0001)
            const gain=.09/rms
            audio.frames.forEach((ch,k)=>ch.forEach((v,j)=>{
                const edge=Math.min(1,(192000-j)/2200)
                if(j<192000)demo.frames[k][i*192000+j]+=v*gain*edge
                demo.frames[k][768000+j]+=v*gain*part.level*.65*Math.min(1,(384000-j)/3600)
            }))
            song.terminate()
        }
        writeFileSync(join(output,(old?'TimGM6mb':'FluidR3')+'.wav'),new Uint8Array(WavFile.encodeFloats(demo)))
    }
}
