import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import {Input,BufferSource,MP3} from 'mediabunny'
import {nightVersion,nightLink,nightCopy,nightLabelsKey} from '../src/flowtu/NightFerryDemo.ts'

test('Both Studio entry paths stay blank by default and preserve explicit demo modes',()=>{
    for(const path of ['/','/create']){
        const mode=query=>nightVersion(new URL(path+query,'https://studio.example').searchParams)
        assert.equal(mode(''),undefined)
        assert.equal(mode('?lang=zh'),undefined)
        assert.equal(mode('?tool=stems'),undefined)
        assert.equal(mode('?example=mix'),'arrange')
        assert.equal(mode('?example=night&score=arrange'),'arrange')
        assert.equal(mode('?example=night&score=lock'),'lock')
        assert.equal(mode('?example=night&score=console'),'console')
        assert.equal(mode('?example=night&score=producer'),'producer')
        assert.equal(mode('?example=night'),'redraw')
    }
    for(const language of ['zh-CN','en','es','pt','ja','ko']){
        const url=new URL(nightLink(language),'https://studio.example')
        assert.equal(url.searchParams.get('lang'),language.split('-')[0])
        assert.equal(nightVersion(url.searchParams),'arrange')
        assert.equal(url.hash,'')
        assert.ok(nightCopy[language].ready)
    }
})

// Keep the native project's graph out of this test while loading the exact
// bundled MP3s the demo chooses. No server, audio output or credentials.
const stubs={
    '@opendaw/studio-core':`export const AudioContentFactory={createNotStretchedRegion({targetTrack,position,waveformOffset}){
        const clip={position,waveformOffset,duration:{setValue:v=>clip.seconds=v},loopDuration:{setValue(){}},address:{uuid:targetTrack.address.uuid+'-clip'}}
        targetTrack.push(clip);return clip
    }}`,
    '@opendaw/studio-adapters':"export const InstrumentFactories={},MetaData={store:(box,value,key)=>box[key]=value}",
    '@opendaw/studio-boxes':'export const AudioFileBox={}',
    '@opendaw/lib-dsp':'export const PPQN={Bar:2400}',
    '@opendaw/lib-std':'export const Progress={},UUID={parse:s=>s,toString:s=>s}',
    './StudioPalette':'export const assignStudioTint=()=>{}',
    './StudioConductor':"export const seedSongTempo=()=>100,songKeyId='key'",
    './StudioChordTrack':"export const chordTrackKey='chords'",
    './lite-track-edit':'export const liteTracks=p=>p.tracks',
    './work-area':'export const setWorkArea=()=>{}',
    './timeline-seek':'export const seekTimeline=(p,at)=>p.start=at',
    './scoring-model':'export const takeRegion=()=>null'
}
const entry=new URL('../src/flowtu/NightFerry.ts',import.meta.url).href
const hook=registerHooks({
    resolve(spec,ctx,next){
        if(ctx.parentURL===entry){
            if(spec==='./NightFerryDemo'||spec==='./music-separation')return next(spec+'.ts',ctx)
            if(Object.hasOwn(stubs,spec))return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(stubs[spec])}
        }
        return next(spec,ctx)
    },
    load(url,ctx,next){
        if(url!==entry)return next(url,ctx)
        return {format:'module-typescript',shortCircuit:true,source:readFileSync(new URL(url),'utf8').replace('import.meta.env.BASE_URL',"'/'")}
    }
})
const {openNightFerry}=await import(entry).finally(()=>hook.deregister())

test('Try demo loads the four aligned, unmuted B7 stems at zero and preserves a changed project',async t=>{
    const files=[]
    t.mock.method(globalThis,'fetch',async url=>{
        assert.match(url,/^\/flowtu-simple\/night-[a-z]+\.mp3$/)
        files.push(url.split('night-')[1])
        return new Response(readFileSync(new URL('../public'+url,import.meta.url)))
    })
    const project={
        tracks:[],rootBox:{},keepSampleInStorage(){},
        editing:{mark(){},modify(fn){const value=fn();return {unwrap:()=>value}}},
        tempoMap:{secondsToPPQN:x=>x*1000,ppqnToSeconds:x=>x/1000},
        boxGraph:{findBox:()=>({unwrapOrElse:()=>({})})},
        api:{createInstrument(_,row){
            row.clips=[]
            row.clips.address={uuid:row.name+'-track'}
            project.tracks.push(row)
            return {trackBox:row.clips,audioUnitBox:{volume:{setValue:v=>row.db=v},mute:{setValue:v=>row.muted=v}}}
        }}
    }
    const service={project,hasProfile:true,profile:{updateMetaData:(k,v)=>project[k]=v},
        timeline:{range:{showUnitInterval(){}}},sampleManager:{getAudioData(){}},
        sampleService:{async importFile({arrayBuffer,name}){
            const input=new Input({source:new BufferSource(arrayBuffer),formats:[MP3]})
            try{return {duration:await input.computeDuration(),uuid:name}}finally{input.dispose()}
        }}}
    const signal=new AbortController().signal
    let editable=true
    await assert.rejects(openNightFerry(service,signal,()=>{editable=false},'arrange','en',()=>editable),/changed/)
    assert.equal(project.tracks.length,0)
    files.length=0
    // Seeding the tempo marks the project dirty. Only gate against external
    // edits before the transaction, not midway through our own changes.
    project.editing.mark=()=>{project.dirty=true}
    await openNightFerry(service,signal,undefined,'arrange','en',()=>!project.dirty)
    assert.deepEqual(files,['glock.mp3','mdrums.mp3','mbass.mp3','mkeys.mp3'])
    assert.equal(project.name,'Night Ferry')
    const labels=project.rootBox[nightLabelsKey]
    assert.equal(labels.project,project.name)
    assert.equal(labels['section:100'],project.name)
    assert.equal(labels['Drums-track'],'Drums')
    assert.equal(labels['Piano-track-clip'],'Piano')
    assert.equal(project.rootBox.key,'Em')
    assert.equal(project.start,0)
    assert.deepEqual(project.tracks.map(r=>r.name),['Guitar','Drums','Bass','Piano'])
    for(const track of project.tracks){
        assert.equal(track.muted,false)
        assert.equal(track.clips.length,1)
        assert.equal(track.clips[0].position,0)
        assert.equal(track.clips[0].seconds,project.tracks[0].clips[0].seconds)
        assert.ok(track.clips[0].seconds>38&&track.clips[0].seconds<39)
    }
    await assert.rejects(openNightFerry(service,signal,undefined,'arrange','en'),/changed/)
    assert.equal(files.length,4)
})
