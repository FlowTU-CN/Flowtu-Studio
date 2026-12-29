import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'

// Run the actual workbench, request builders and placement logic with a local,
// pre-populated project. No audio device, provider key or network is needed.
const entry=new URL('../src/flowtu/Generation.ts',import.meta.url).href
const audio=new URL('./generation-audio.ts',entry).href
const hooks=registerHooks({
    resolve(specifier,context,next){
        if([entry,audio].includes(context.parentURL)&&specifier.startsWith('./')&&!specifier.endsWith('.ts')&&!specifier.endsWith('.mjs'))return next(specifier+'.ts',context)
        return next(specifier,context)
    },
    load(url,context,next){
        if(url!==entry&&url!==audio)return next(url,context)
        const code=readFileSync(new URL(url),'utf8').replace(/^import [^']*'([^']+)'/gm,(line,id)=>
            /^\.\/(canvas-draft|studio-api\.ts|studio-transport\.mjs|StudioRedraw|music-separation|generation-styles|generation-audio|lyria-actions|studio-creation|smart-music|mureka-workbench)$/.test(id)?line:'')
        const common=`
            const pickupInfo=()=>({first:0}),timelinePosition=p=>p.head,liteTracks=p=>p.tracks
            const MetaData={read:()=>[{at:0,name:'Cmaj7'}]}
        `
        const stubs=url===audio?`const projectMusicFetch=()=>fetch
            const AudioData={create:(rate,len)=>({frames:[new Float32Array(len)]})}
            const WavFile={encodeFloats:data=>'trimmed '+data.frames[0].length}`:`
            const workbenchSong=()=>({refresh(){},stop(){}}),caption=s=>s
            const sources={selected:()=>({version:'p1-previous',duration:211})}
            const areaDescription=()=>({bars:2}),areaTime=String,readChordTrack=()=>[]
            const watchStudioTarget=()=>({check(){},valid:()=>true,terminate(){}})
            const originalRequest=input=>input,generatedSongKey=async()=>''
            const projectLink=()=>{},takeRegion=()=>{},seekTimeline=()=>{}
            const AudioRegionBoxAdapter=class{}
            const importMedia=(service,file,destination,pulse)=>service.accept(file,destination,pulse)
            const analyzeStudioHarmony=(service,range)=>service.analyze(range),scoreContext=()=> 'Guide'
        `
        return {format:'module-typescript',shortCircuit:true,source:code+common+stubs}
    }
})
const {createGeneration}=await import(entry).finally(()=>hooks.deregister())

class Element {
    slots=new Map()
    value='';dataset={};firstChild={};style={setProperty(){}};classList={toggle(){}}
    options=[{}]
    add(){} append(){} prepend(){} pause(){} remove(){} removeAttribute(){} setAttribute(){} toggleAttribute(){}
    replaceChildren(...nodes){this.options=nodes}
    getClientRects(){return [{}]}
    querySelector(key){
        if(!this.slots.has(key))this.slots.set(key,new Element())
        return this.slots.get(key)
    }
    querySelectorAll(key){
        if(key==='input'||key==='.fg-interval input')return [new Element(),new Element()]
        if(key==='button')return Array.from({length:5},()=>new Element())
        return []
    }
}

test('Workbench and direct composer submit free songs in existing projects, clearing stale constraints across providers',async t=>{
    const requests=[],imports=[],analysis=[],pending=[]
    let music='lyria',configured=true,area={start:0,end:0}
    const globals={
        document:{createElement:()=>new Element()},Option:class extends Element{constructor(text,value){super();this.text=text;this.value=value??text}},Audio:Element,
        window:globalThis,IntersectionObserver:class{disconnect(){}},
        fetch:async(path,options)=>{
            if(path==='/api/e/me/studio/music/status')return Response.json({configured,provider:'Lyria',capabilities:['song-gen'],
                projectOriginals:true,mureka:{configured:true,capabilities:['song-gen']}})
            requests.push([path,JSON.parse(options.body)])
            return new Response('uncut song',{headers:{'content-type':'audio/mpeg','X-Flowtu-Version':'p1-song'}})
        }
    }
    for(const [key,val] of Object.entries(globals)){
        const before=globalThis[key]
        globalThis[key]=val
        t.after(()=>{if(before===undefined)delete globalThis[key];else globalThis[key]=before})
    }
    const off={getValue:()=>false,subscribe:()=>({terminate(){}})}
    const project={head:43,tracks:[{label:'Guitar',track:{enabled:{getValue:()=>true}},unit:{box:{mute:off,volume:off}},
            clips:[{region:{},start:0,end:240}]}],
        tempoMap:{ppqnToSeconds:Number,secondsToPPQN:Number,getTempoAt:()=>135,intervalToSeconds:(a,b)=>b-a},
        timelineBoxAdapter:{signatureTrack:{barLengthAt:()=>4,signatureAt:()=>[4,4]}}}
    const service={hasProfile:true,project,engine:{isPlaying:off,isRecording:off,isCountingIn:off},
        audioContext:{decodeAudioData:async()=>({duration:211,length:2110,sampleRate:10,numberOfChannels:1,getChannelData:()=>new Float32Array(2110)})},
        analyze:range=>{analysis.push(range);return {tracks:['Guitar'],bpm:135,confidence:{key:0},summary:'Guide'}},
        async accept(file,dest,at){
            imports.push({at,keep:dest.preserveSelection(),window:dest.sourceWindow,bytes:await file.text()})
        }}
    const panel=createGeneration(service,{music:()=>music,currentArea:()=>area,canEdit:()=>true,
        recording:()=>false,key:()=>'Em',tell(){},begin:s=>{pending.push(s);return ()=>{}}})
    t.after(()=>panel.dispose())
    const setArea=s=>panel.refresh(area=s,true)
    const get=s=>panel.element.querySelector(s)
    const menu=get('.fg-edit select')
    assert.equal(menu.options.length,12)
    assert.ok(!menu.options.some(o=>o.dataset.slot==='backing'||o.dataset.slot==='remix'))
    assert.equal(menu.options.find(o=>o.dataset.slot==='replace').value,'replace')
    const length=get('.fg-length input')
    const press=dataset=>panel.element.onclick({target:{closest:()=>({dataset})}})
    const submit=()=>panel.prepareAction('song-gen','Indie pop, 8 bars of piano, drums after 12 seconds\nLyrics: 10 seconds to midnight',undefined,[],
        {music,signal:new AbortController().signal,current:()=>true})
    await panel.refreshStatus()
    assert.equal(length.value,'')
    length.valueAsNumber=25
    length.onchange()
    assert.equal(length.value,'25')
    music='mureka'
    panel.musicChanged()
    setArea({start:10,end:18,trackId:'guitar'})
    const whole=get('.fg-whole input')
    whole.checked=true
    whole.onchange()
    setArea({start:43,end:43})
    assert.equal(whole.checked,false)
    music='lyria'
    panel.musicChanged()
    assert.equal(length.value,'')
    press({bars:'4'})
    assert.equal(length.value,'16')
    press({bars:'0'})
    assert.equal(length.value,'')
    const brief=get('.fg-custom textarea')
    brief.value='Piano'
    brief.oninput()
    press({g:'submit'})
    await new Promise(done=>setImmediate(done))
    assert.equal(requests[0][1].prompt,'Piano')
    for([music,configured] of [['lyria',true],['mureka',true],['flowtu',true],['flowtu',false]]){
        panel.musicChanged()
        await submit()
        const [path,body]=requests.at(-1)
        assert.ok(path.endsWith(music==='mureka'||!configured?'/generate':'/song-gen'))
        assert.equal(body.kind,'song-gen')
        assert.equal(body.lyrics,'10 seconds to midnight')
        assert.match(body.prompt,/8 bars of piano, drums after 12 seconds/)
        assert.doesNotMatch(body.prompt,/135|BPM|Guitar|Em|Cmaj7|Guide/)
    }
    assert.equal(requests.length,5)
    for(const [,body] of requests)for(const key of ['duration','targetSeconds','start','reference','parent','tracks','bpm','key','guide'])
        assert.ok(!(key in body),key)
    assert.deepEqual(analysis,[])
    assert.deepEqual(pending,[])
    assert.equal(imports.length,5)
    for(const info of imports)assert.deepEqual(info,{at:43,keep:true,window:undefined,bytes:'uncut song'})

    configured=true
    music='lyria'
    panel.musicChanged()
    setArea({start:10,end:18})
    await submit()
    assert.equal(requests.at(-1)[1].duration,8)
    assert.equal(requests.at(-1)[1].guide,'Guide')
    assert.equal(analysis.length,1)
    assert.deepEqual(imports.at(-1).window,{offset:0,length:8})
    assert.equal(imports.at(-1).at,10)
    setArea({start:43,end:43})
    length.valueAsNumber=25
    length.onchange()
    press({g:'submit'})
    await new Promise(done=>setImmediate(done))
    assert.equal(requests.at(-1)[1].duration,25)
    assert.equal(requests.at(-1)[1].guide,undefined)
    assert.deepEqual(imports.at(-1).window,{offset:0,length:25})
    assert.equal(imports.at(-1).at,43)
    assert.equal(analysis.length,1)

    // Video scoring needs a duration without projecting a fake area onto the timeline.
    const cue=provider=>panel.prepareAction('song-gen','Film score',undefined,['Instrumental'],{
        signal:new AbortController().signal,current:()=>true,music:provider,pictureSpan:{start:2,end:14},pictureTitle:'Video scoring'
    })
    for(const provider of ['lyria','mureka','flowtu']){
        music=provider==='lyria'?'mureka':'lyria'
        panel.musicChanged()
        await cue(provider)
        assert.equal(imports.at(-1).at,2)
        assert.equal(imports.at(-1).keep,true)
        assert.ok(requests.at(-1)[0].endsWith(provider==='mureka'?'/generate':'/song-gen'))
        if(provider!=='mureka')assert.deepEqual(imports.at(-1).window,{offset:0,length:12})
        else assert.equal(imports.at(-1).bytes,'trimmed 120')
        assert.deepEqual(area,{start:43,end:43})
        await submit()
        assert.ok(requests.at(-1)[0].endsWith(music==='mureka'?'/generate':'/song-gen'))
        assert.equal(requests.at(-1)[1].duration,undefined)
    }
    configured=false
    const before=requests.length
    await assert.rejects(cue('lyria'),/Lyria/)
    assert.equal(requests.length,before)
    await cue('flowtu')
    assert.ok(requests.at(-1)[0].endsWith('/generate'))
    configured=true
    music='lyria';panel.musicChanged()
    panel.open('sample',false)
    music='mureka'
    panel.musicChanged()
    assert.equal(panel.operation,'song-gen')
    assert.equal(menu.options.length,8)
    assert.ok(menu.options.every(o=>!o.value.startsWith('go-')))
    // Let the final model change finish its asynchronous status refresh before restoring the DOM.
    await new Promise(resolve=>setImmediate(resolve))
})
