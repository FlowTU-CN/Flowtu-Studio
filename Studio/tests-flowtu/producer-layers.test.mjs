import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

// Exercise the true provider serialization and dispatch, replacing hardware,
// network and mutable project dependencies. Each test owns its own scratch copy.
const entry=new URL('../src/flowtu/ProducerLayers.ts',import.meta.url).href
const calibration=new URL('../src/flowtu/LyriaCalibration.ts',import.meta.url).href
const imports={
    './StemRecovery':new URL('../src/flowtu/StemRecovery.ts',import.meta.url).href,
    './music-separation':new URL('../src/flowtu/music-separation.ts',import.meta.url).href,
    './generation-audio':"export const readMusicReference=async file=>({mimeType:file.type,data:Buffer.from(await file.arrayBuffer()).toString('base64')})",
    './LyriaCalibration':calibration,
    './lyria-portable':new URL('../src/flowtu/lyria-portable.ts',import.meta.url).href,
    '@opendaw/lib-dsp':"export const WavFile={encodeInts16:input=>globalThis.layerTest.encode(input)}",
    './ReferenceAudio':'export const alignReference=(service,...args)=>service.align(...args)',
    './ReferenceGrid':new URL('../src/flowtu/ReferenceGrid.ts',import.meta.url).href,
    './StudioScoreLock':'export const captureScore=(project,...args)=>project.score(...args)',
    './SmartVoice':'export const inspectMusicVoice=audio=>globalThis.layerTest.detect(audio)',
    './WorkbenchAudio':'export const compactReference=()=>{throw Error("oversize")}',
    './StudioInstruments':'export const sampledTone=(s,t)=>({font:t})',
    './StudioSoundfonts':'export const loadInstrument=(copy,font)=>copy.load(font)',
    './StudioMidi':'export const createStudioMidi=(copy,...args)=>copy.create(...args)',
    './take-audition':'export const renderAsset=(copy,...args)=>copy.render(...args)'
}
// Exercise the real time conversions. Only the stretch renderer and unrelated
// project metadata dependencies need substitutes in this headless test.
const calibrationImports={
    '@opendaw/lib-dsp':'export const LoopableRegion={},TimeBase={},WavFile={}',
    '@opendaw/studio-adapters':'export const AudioRegionBoxAdapter=class{},MetaData={},ProjectSkeleton={}',
    '@opendaw/studio-boxes':'export class AudioFileBox{}',
    './lyria-project':'export const lyriaLinkKey="",readLink=()=>{}',
    './lyria-portable':imports['./lyria-portable'],
    './SongInfo':'export const infoKey=""',
    './music-separation':'export const audioOriginKey=""',
    './ReferenceStretch':'export const stretchReference=(service,...args)=>service.stretch(...args)'
}
const hooks=registerHooks({resolve(name,context,next){
    const targets=context.parentURL===entry?imports:context.parentURL===calibration?calibrationImports:undefined
    if(targets&&Object.hasOwn(targets,name)){
        const value=targets[name]
        return {url:value.startsWith('file:')?value:'data:text/javascript,'+encodeURIComponent(value),shortCircuit:true}
    }
    return next(name,context)
}})
const {buildProducerLayers}=await import(entry)
hooks.deregister()

class AudioBuffer {
    constructor({length,sampleRate=48000,numberOfChannels=1}){
        Object.assign(this,{length,numberOfChannels,sampleRate,duration:length/sampleRate})
        this.samples=Array.from({length:numberOfChannels},()=>new Float32Array(length))
    }
    getChannelData(c){return this.samples[c]}
}
const midi={tone:'keys',gainDb:-12,notes:[{beat:1,length:1,pitch:66,velocity:.7}]}
const cloud={tool:'lyria.layer',instrument:'Guitar',prompt:'Light rhythm',gainDb:-6}
function session(t,duration=1){
    const n=48000*duration,area={start:19.3,end:19.3+duration,clipId:'A'}
    const call={requests:[],progress:[],renders:[],detected:[],aligned:0,terminated:0,voice:'instrumental'}
    const controller=new AbortController()
    const opts={prompt:'人声保留，补一层键盘',bpm:100,key:'Em',guide:'Keep the melody.',tracks:['Keys','Drums'],
        signal:controller.signal,reference:[new Float32Array(n).fill(.25),new Float32Array(n).fill(.125)],
        instrumental:true,sunoMode:'key',check(){if(call.stale)throw Error('stale')},progress:text=>call.progress.push(text)}
    const decoder=async()=>{
        const b=new AudioBuffer({length:n+4800,numberOfChannels:1})
        b.getChannelData(0).fill(.5,4800)
        return b
    }
    const copy={
        tempoMap:{secondsToPPQN:seconds=>1000*seconds},
        load:font=>{call.font=font},
        create:(selection,prompt,model)=>{
            call.midi={selection,prompt,model}
            return {selection:{clipId:'scratch'}}
        },
        render:(...args)=>{
            if(call.fail)throw Error('failed')
            call.renders.push(args)
            return {sampleRate:48000,frames:[new Float32Array(n-800).fill(.25)]}
        },
        terminate:()=>{call.terminated++}
    }
    const project={copy:()=>copy,score:(start,end,offset)=>{
        assert.deepEqual([start,end,offset],[area.start,area.end,0])
        return {meter:'4/4',bpm:100,end:duration,beats:[{start:0,down:true}],chords:[{start:0,name:'B7'}]}
    }}
    const service={project,audioContext:{sampleRate:48000,decodeAudioData:decoder},
        align:(buffer,score,signal,progress,attack)=>{
            call.aligned++
            call.attack=attack
            return {offset:.1,buffer,summary:'Aligned'}
        }}
    const mock={
        AudioBuffer,
        OfflineAudioContext:class{constructor(ch,length,rate){
            assert.equal(rate,48000)
            this.decodeAudioData=decoder
        }},
        layerTest:{
            encode:buffer=>{
                call.input=buffer
                return Buffer.from('RIFF0000WAVEfmt '+'.'.repeat(32))
            },
            detect:buffer=>{call.detected.push(buffer);return call.voice}
        },
        fetch:async(path,init)=>{
            if(call.refusal&&path.endsWith('/music/status'))return Response.json({separation:{
                provider:'Mureka',configured:true,instruments:['Guitar'],instrumentalOnly:false}})
            call.requests.push({path,body:JSON.parse(init.body)})
            if(call.refusal&&JSON.parse(init.body).provider==='Lyria')
                return Response.json({error:'Lyria 未通过相似性检查'},{status:422})
            if(call.abort)controller.abort()
            if(call.reject)return Response.json({error:'rejected'},{status:422})
            if(path.endsWith('/separate')&&JSON.parse(init.body).provider==='Mureka'){
                const form=new FormData()
                form.set('Guitar',new Blob(['wave'],{type:'audio/wav'}),'Guitar.wav')
                return new Response(form)
            }
            return new Response('wave',{headers:{'content-type':'audio/wav'}})
        }
    }
    for(const [name,value] of Object.entries(mock)){
        const prev=globalThis[name]
        globalThis[name]=value
        t.after(()=>{if(prev===undefined)delete globalThis[name];else globalThis[name]=prev})
    }
    return {run:first=>buildProducerLayers(service,area,first,opts),call,n,service,area,opts}
}

test('MIDI stays on a copy with the exact selection, renders dry at 48k, and releases resources on failure',async t=>{
    const {run,n,area,call,opts}=session(t)
    const [part]=await run({midi})
    assert.equal(part.id,'128')
    assert.equal(part.gainDb,-12)
    assert.deepEqual(call.midi,{selection:area,prompt:'keys',model:midi})
    assert.equal(call.font,'keys')
    assert.deepEqual(call.renders[0],['scratch',48000,opts.signal,['scratch'],{start:19300,end:20300},true])
    for(const ch of part.channels){
        assert.equal(ch.length,n)
        assert.equal(ch[0],0)
        assert.equal(ch[1000],.25)
        assert.equal(ch[n-801],0)
        assert.equal(ch[n-1],0)
    }
    assert.equal(call.terminated,1)
    call.fail=true
    await assert.rejects(run({cloud,midi}),/failed/)
    assert.equal(call.terminated,2)
    assert.equal(call.requests.length,0)
})

test('A linked Lyria layer receives the selected range and grid, preserving its opening rest and reference',async t=>{
    const {run,n,opts,call,service}=session(t)
    service.audioContext={sampleRate:44100}
    const [result,notes]=await run({cloud,midi})
    assert.equal(result.id,'127')
    assert.equal(result.role,'Guitar')
    assert.equal(notes.id,'128')
    assert.equal(call.requests.length,1)
    const {path,body}=call.requests[0]
    assert.equal(path,'/api/e/me/studio/music/stem')
    assert.equal(body.provider,'Lyria')
    assert.equal(body.duration,1)
    assert.deepEqual(body.layerRange,{offset:0,length:1})
    assert.equal(body.history,'off')
    assert.match(body.prompt,/Light rhythm/)
    assert.doesNotMatch(body.prompt,/isolate|no other instruments/i)
    assert.match(body.guide,/B7/)
    assert.match(body.guide,/Keep the melody/)
    assert.equal(call.input.duration,4)
    assert.equal(call.input.getChannelData(0)[n-1],.25)
    assert.equal(call.input.getChannelData(1)[n],0)
    assert.equal(call.aligned,0)
    assert.equal(call.detected[0].length,n)
    assert.equal(call.detected[0].getChannelData(0)[1000],0)
    assert.notEqual(...result.channels)
    for(const ch of result.channels){
        assert.equal(ch.length,n)
        assert.equal(ch[4799],0)
        assert.equal(ch[4800],.5)
        assert.equal(ch[n-1],0)
    }
    assert.ok(opts.reference[0].every(v=>v===.25))
})

test('A full-length Lyria reference stays on the recording clock, whereas Mureka still aligns a new performance',async t=>{
    const {run,call}=session(t,4)
    const [linked]=await run({cloud})
    assert.equal(call.requests[0].body.layerRange,undefined)
    assert.equal(call.aligned,0)
    assert.equal(linked.channels[0][1000],0)
    const [fresh]=await run({cloud:{...cloud,tool:'mureka.layer'}})
    assert.equal(call.aligned,1)
    assert.equal(call.attack,0)
    assert.equal(fresh.channels[0][1000],.5)
    assert.match(call.requests[1].body.prompt,/Isolated Guitar only/)
    assert.equal(call.requests[1].body.layerRange,undefined)
})

test('Mureka separation preserves the sample clock and receives only the requested instrument',async t=>{
    const {run,call,opts}=session(t,4)
    opts.instrumental=false
    await assert.rejects(run({cloud:{...cloud,tool:'lyria.separate'}}),/纯器乐/)
    const [result]=await run({cloud:{...cloud,tool:'mureka.separate'}})
    assert.equal(call.requests.length,1)
    assert.deepEqual(call.requests[0].body.instruments,['Guitar'])
    assert.equal(call.aligned,0)
    assert.equal(result.channels[1][1000],0)
    assert.equal(result.channels[1][4900],.5)
})

test('A verified Lyria selection uses the signed parent, never the vocal waveform, and crops on the source clock',async t=>{
    const {run,call,opts}=session(t)
    opts.instrumental=false
    opts.branch={version:'private-handle',history:'signed',cutAt:.1,duration:8}
    const [layer]=await run({cloud})
    const {body}=call.requests[0]
    assert.equal(body.parent,'private-handle')
    assert.equal(body.history,'signed')
    assert.doesNotMatch(body.prompt,/instrumental only|no vocals/i)
    assert.equal(body.reference,undefined)
    assert.equal(call.input,undefined)
    assert.deepEqual(body.layerRange,{offset:.1,length:1})
    assert.match(body.guide,/0.1 s on the supplied recording/)
    assert.equal(call.aligned,0)
    assert.equal(layer.channels[0][1000],.5)
})

test('Calibrated Lyria layers and separation use original times and mix only the re-timed selection',async t=>{
    const {run,call,service,opts,n}=session(t)
    opts.instrumental=false
    const stemClock=[{source:1,target:0},{source:2,target:1},{source:3.5,target:2}]
    opts.branch={version:'private-handle',history:'signed',cutAt:.5,duration:2,stemClock}
    service.project.score=()=>({start:0,end:1,meter:'4/4',bpm:100,
        beats:[{start:.75,end:1,down:true}],chords:[{start:.75,end:1,name:'C'}]})
    const decoded=new AudioBuffer({length:4*n})
    decoded.getChannelData(0).fill(.75,n,3.5*n)
    service.audioContext.decodeAudioData=async()=>decoded
    service.audioContext.createBuffer=(numberOfChannels,length,sampleRate)=>new AudioBuffer({numberOfChannels,length,sampleRate})
    let renders=0
    service.stretch=async(input,anchors,signal)=>{
        renders++
        assert.equal(signal,opts.signal)
        assert.equal(input.duration,2.5)
        assert.ok(input.getChannelData(0).every(v=>v===.75))
        assert.deepEqual(anchors,[{source:0,target:0},{source:1,target:1},{source:2.5,target:2}])
        const output=new AudioBuffer({length:2*n})
        output.getChannelData(0).fill(.8).fill(0,.5*n,.6*n).fill(.25,.6*n,1.5*n)
        return output
    }
    for(const tool of ['lyria.layer','lyria.separate']){
        const [layer]=await run({cloud:{...cloud,tool}})
        const {body}=call.requests.at(-1)
        assert.equal(body.parent,opts.branch.version)
        assert.equal(body.history,'signed')
        assert.equal(body.reference,undefined)
        assert.equal(body.stemClock,undefined)
        if(tool==='lyria.layer'){
            assert.deepEqual(body.layerRange,{offset:1.5,length:1.25})
            assert.equal(body.duration,1.25)
            assert.equal(body.bpm,80)
            assert.match(body.guide,/1.5 s on the supplied recording/)
            assert.match(body.guide,/0.875 C/)
            assert.match(body.guide,/First grid pulse at 0.875/)
        }
        assert.equal(call.detected.at(-1).length,n)
        for(const channel of layer.channels){
            assert.equal(channel.length,n)
            assert.equal(channel[4799],0)
            assert.equal(channel[4800],.25)
            assert.equal(channel[n-1000],.25)
        }
    }
    assert.equal(renders,2)
    assert.equal(call.aligned,0)
    assert.equal(call.input,undefined)
    assert.equal(opts.branch.cutAt,.5)
    assert.equal(stemClock[0].source,1)
    service.stretch=async()=>{call.stale=true;return decoded}
    await assert.rejects(run({cloud}),/stale/)
    assert.equal(call.detected.length,2)
})

test('Explicit new singing can use instrumental audio or a signed song and is checked as a vocal performance',async t=>{
    const {run,call,opts}=session(t)
    opts.prompt='给这段加一轨女声，带一点混响'
    const performance={cloud:{...cloud,instrument:'Vocals',prompt:'A soft lead vocal'}}
    call.voice='vocals'
    const [layer]=await run(performance)
    assert.equal(layer.role,'Vocals')
    assert.ok(call.requests[0].body.reference)
    assert.equal(call.requests[0].body.instrument,'Vocals')
    assert.doesNotMatch(call.requests[0].body.prompt,/instrumental only|no vocals/i)
    opts.instrumental=false
    await assert.rejects(run(performance),/纯器乐/)
    assert.equal(call.requests.length,1)
    opts.branch={version:'private-handle',history:'signed',cutAt:0,duration:9}
    await run(performance)
    assert.equal(call.requests[1].body.parent,'private-handle')
    assert.equal(call.requests[1].body.reference,undefined)
    call.voice='instrumental'
    await assert.rejects(run(performance),/未检测到所选声部/)
    assert.equal(call.requests.length,3)
})

test('Unrequested vocal/full-mix tools and stale submissions are rejected, no provider fallback on failed or uncertain audio',async t=>{
    const {run,call}=session(t)
    for(const instrument of ['Vocals','Instrumental'])await assert.rejects(run({cloud:{...cloud,instrument}}))
    await assert.rejects(run({cloud:{...cloud,tool:'lyria.replace'}}))
    call.stale=true
    await assert.rejects(run({cloud}),/stale/)
    assert.equal(call.requests.length,0)
    call.stale=false
    for(const voice of ['vocals','unknown']){
        call.voice=voice
        await assert.rejects(run({cloud}),/停止导入/)
    }
    call.reject=true
    await assert.rejects(run({cloud}),/rejected/)
    assert.equal(call.requests.length,3)
})

test('No vocal recording is sent to Lyria or Suno. Abort between submission and decoding is final.',async t=>{
    const {run,opts,call}=session(t)
    opts.instrumental=false
    await run({cloud})
    await assert.rejects(run({cloud:{...cloud,tool:'suno.layer'}}),/授权范围/)
    assert.equal(call.requests.length,1)
    call.abort=true
    await assert.rejects(run({cloud}),{name:'AbortError'})
    assert.deepEqual(call.requests.map(r=>r.path),['/api/e/me/studio/music/stem','/api/e/me/studio/music/stem'])
    assert.ok(call.requests.every(r=>!r.body.reference))
    assert.ok(call.requests.every(r=>!r.body.layerRange))
    assert.match(call.requests[0].body.prompt,/Isolated Guitar only/)
    assert.equal(call.aligned,1)
    assert.equal(call.detected.length,1)
})

test('The producer hears both layers and revises their levels without repeating generation or MIDI rendering',async t=>{
    const {producerSession}=await import('../src/flowtu/producer-session.mjs')
    const {run,opts,call,n}=session(t,3)
    const reviews=[]
    const result=await producerSession({
        input:{channels:[{id:1,role:'Drums',audible:true,editable:true}]},tracks:[{id:'1',channels:opts.reference}],
        bpm:100,focus:opts.reference,overview:opts.reference,progress:opts.progress,check:opts.check,
        makeLayers:run,decide:async request=>{
            if(request.phase==='plan')return {action:'apply',cloud:{...cloud,gainDb:-22},midi:{...midi,gainDb:-22},steps:[]}
            assert.deepEqual(request.channels.map(c=>c.id),[1,127,128])
            assert.match(request.layout,/B processed/)
            reviews.push(request.audio)
            return reviews.length===1?{action:'revise',steps:[{track:128,control:'gainDb',value:-18}]}:
                {action:'accept',steps:[]}
        }
    })
    assert.equal(reviews.length,2)
    assert.notEqual(...reviews)
    assert.equal(result.render.channels[0].length,n)
    assert.equal(result.settings.find(s=>s.track===128).value,-18)
    assert.equal(result.settings.find(s=>s.track===127).value,-22)
    assert.equal(call.requests.length,1)
    assert.equal(call.renders.length,1)
})

test('Lyria 拒绝后取消补齐或工程发生变化均不能向 Mureka 提交',async t=>{
    const {run,call,opts}=session(t,4)
    call.refusal=true
    const split={cloud:{...cloud,tool:'lyria.separate'}}
    let shown=0
    opts.confirmRecovery=async()=>{shown++;return false}
    await assert.rejects(run(split),/未提交 Mureka/)
    opts.confirmRecovery=async()=>{shown++;call.stale=true;return true}
    await assert.rejects(run(split),/stale/)
    assert.equal(shown,2)
    assert.deepEqual(call.requests.map(r=>r.body.provider),['Lyria','Lyria'])
})
