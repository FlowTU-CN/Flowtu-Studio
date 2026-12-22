import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

// Substitute the DAW boundary, keeping the exact selection filter, clock and
// PCM encoder used in the browser. Never open an audio device or send audio.
const moduleURL=new URL('../src/flowtu/WorkbenchAudio.ts',import.meta.url).href
const imports={
    '@opendaw/studio-adapters':'export class NoteRegionBoxAdapter {}',
    '@opendaw/lib-dsp':'export const LoopableRegion={}',
    './take-audition':'export const renderAsset=(project,...args)=>project.render(...args)',
    './lite-track-edit':'export const liteTracks=project=>project.rows'
}
const hooks=registerHooks({resolve(specifier,context,next){
    if(context.parentURL===moduleURL&&Object.hasOwn(imports,specifier))
        return {url:'data:text/javascript,'+encodeURIComponent(imports[specifier]),shortCircuit:true}
    return next(specifier,context)
}})
const {selectedReference}=await import(moduleURL)
hooks.deregister()

function fixture(){
    const clip=(id,start,end,mute=false)=>({id,start,end,region:{mute}})
    const calls=[]
    const project={
        tempoMap:{secondsToPPQN:s=>s*1000,intervalToSeconds:(a,b)=>(b-a)/1000},
        rows:[
            {id:'unrelated',clips:[clip('other-song',0,50)]},
            {id:'lane',clips:[clip('previous',2,5),clip('target',5,8),clip('parallel',5,8),clip('muted',5,8,true),clip('next',8,12)]}
        ],
        render(id,sampleRate,signal,parts,range,dry){
            signal.throwIfAborted()
            calls.push({id,parts,range,dry})
            const signalLength=Math.round((range.end-range.start)/1000*sampleRate)
            return {sampleRate,frames:[new Float32Array(signalLength).fill(.5)]}
        }
    }
    return {service:{hasProfile:true,project},calls}
}

test('A partial clip renders only the named performance and pads only with silence',async()=>{
    const {service,calls}=fixture()
    const area={start:5.25,end:6.5,trackId:'lane',clipId:'target'}
    const file=await selectedReference(service,area,true)
    assert.deepEqual(calls,[{id:'target',parts:['target'],range:{start:5250,end:6500},dry:true}])
    assert.equal(file.type,'audio/wav')
    const bytes=Buffer.from(await file.arrayBuffer())
    assert.equal(bytes.toString('ascii',0,4),'RIFF')
    const rate=bytes.readUInt32LE(24)
    assert.equal(bytes.length,44+rate*4*2)
    assert.equal(bytes.readInt16LE(44),16384)
    const end=44+rate*1.25*2
    assert.equal(bytes.readInt16LE(end-2),16384)
    assert.ok(bytes.subarray(end).every(value=>value===0))
})
test('A lane range excludes muted and adjacent clips and never falls back to a different recording',async()=>{
    const {service,calls}=fixture()
    const area={start:5,end:8,trackId:'lane'}
    await selectedReference(service,area,true)
    assert.deepEqual(calls,[{id:'target',parts:['target','parallel'],range:{start:5000,end:8000},dry:true}])
    await assert.rejects(selectedReference(service,{...area,clipId:'other-song'},true))
    await assert.rejects(selectedReference(service,{...area,clipId:'target',start:8,end:9},true))
    await assert.rejects(selectedReference(service,{...area,trackId:'removed'},true))
    assert.equal(calls.length,1)
})

test('Exactly three seconds of input keep the original endpoint when cached for continuation',async()=>{
    const {service}=fixture()
    const audio=await selectedReference(service,{start:5,end:8,trackId:'lane',clipId:'target'},true)
    const wav=Buffer.from(await audio.arrayBuffer())
    assert.equal(wav.readUInt32LE(40),wav.readUInt32LE(28)*3)
})

test('Short continuations put silence before the phrase and leave the last beat at the join',async()=>{
    const {service}=fixture()
    const area={start:5.25,end:6.5,trackId:'lane',clipId:'target'}
    const audio=await selectedReference(service,area,true,undefined,'start')
    const wav=Buffer.from(await audio.arrayBuffer())
    const rate=wav.readUInt32LE(28)
    assert.equal(wav.readUInt32LE(40),4*rate)
    assert.ok(wav.subarray(44,44+2.75*rate).every(x=>x===0))
    assert.equal(wav.readInt16LE(44+2.75*rate),16384)
    assert.equal(wav.readInt16LE(wav.length-2),16384)
})

test('No renderer errors, empty selection, or invalid samples turn into silent uploads',async()=>{
    const {service}=fixture()
    const area={start:5,end:8,trackId:'lane',clipId:'target'}
    for(const value of [Infinity,NaN,0]){
        service.project.render=()=>({sampleRate:48000,frames:[new Float32Array(48000).fill(value)]})
        await assert.rejects(selectedReference(service,area,true),/静音/)
    }
    await assert.rejects(selectedReference(service,{...area,placement:true},true),/选区/)
})

test('Loud piano chords keep their stereo dynamics rather than clipping on WAV export',async()=>{
    const {service}=fixture()
    const area={start:5,end:8,trackId:'lane',clipId:'target'}
    service.project.render=()=>({sampleRate:48000,frames:[Float32Array.of(2,-1.5),Float32Array.of(.5,-1)]})
    const bytes=Buffer.from(await (await selectedReference(service,area,true)).arrayBuffer())
    assert.equal(bytes.readInt16LE(44),Math.round(.98*32767))
    assert.equal(bytes.readInt16LE(46),Math.round(.245*32767))
    assert.equal(bytes.readInt16LE(48),Math.round(-.735*32768))
})
