import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {ProjectSkeleton,InstrumentFactories}=await import('@opendaw/studio-adapters')
const {Project,SoundfontStorage,AudioContentFactory}=await import('@opendaw/studio-core')

const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:(uuid:unknown)=>({uuid,soundfont:Option.None,state:{type:'loaded'},subscribe:()=>Terminable.Empty})}
} as never
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const {AudioFileBox,SoundfontDeviceBox}=await import('@opendaw/studio-boxes')
const {MetaData}=await import('@opendaw/studio-adapters')
const {readMidi,importMedia,canSeedReference}=await import('../src/flowtu/media-import')
const {autoMatchInstrument,instrumentPreset,transcribedVoices,guessInstrument}=await import('../src/flowtu/StudioInstruments')
const {readChordTrack,mergeChords,chordTrackKey}=await import('../src/flowtu/StudioChordTrack')
await import('../src/flowtu/analysis/runtime.js')
const {prepareCalibration,applyCalibration}=await import('../src/flowtu/analysis/tempo-calibration-graph.js')
const {seedSongTempo,pickupInfo,hasTempoLane,conductorGrid,conductorPoints,tempoAt,updateBpm,keyName}=await import('../src/flowtu/StudioConductor')
const {editTempoPoint,removeTempoPoint,tempoEvent,nearestTempoBeat,moveGridPulse}=await import('../src/flowtu/StudioTempoEdit')
const {projectClicks,projectGrid}=await import('../src/flowtu/analysis/tempo-calibration-clicks.js')
assert.equal(keyName('F#m'),'F♯m')
assert.equal(keyName('Bb'),'B♭')
assert.equal(keyName('not a key'),'')
{
    const {drawProjectTempo}=await import('../src/flowtu/analysis/project-rhythm.js')
    const pen=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const events=()=>pen.timelineBoxAdapter.tempoTrackEvents.unwrap().events.asArray()
    updateBpm(pen,0,300)
    assert.equal(tempoAt(pen,0),300)
    assert.throws(()=>updateBpm(pen,0,300.01),/300 BPM/)
    assert.throws(()=>editTempoPoint(pen,960,301),/300 BPM/)
    assert.throws(()=>drawProjectTempo(pen,[{time:0,bpm:300},{time:1,bpm:301}]),/300 BPM/)
    assert.ok(pen.editing.undo())
    assert.equal(tempoAt(pen,0),120)
    editTempoPoint(pen,7680,90)
    const old=events().map(e=>e.position)
    drawProjectTempo(pen,[{time:1,bpm:90},{time:2,bpm:150},{time:3,bpm:150}])
    assert.equal(tempoAt(pen,1919),120)
    assert.equal(tempoAt(pen,1920),90)
    assert.ok(tempoAt(pen,2700)>100&&tempoAt(pen,2700)<150)
    assert.equal(tempoAt(pen,Math.round(pen.tempoMap.secondsToPPQN(3))+2),120)
    const later=events().at(-1)!
    assert.ok(later.position>7680)
    assert.ok(Math.abs(pen.tempoMap.ppqnToSeconds(later.position)-4)<.001)
    assert.equal(later.value,90)
    assert.ok(pen.editing.undo())
    assert.deepEqual(events().map(e=>e.position),old)
    assert.equal(tempoAt(pen,1920),120)
    editTempoPoint(pen,0,120,0,true)
    const read=(time:number)=>tempoAt(pen,Math.round(pen.tempoMap.secondsToPPQN(time)))
    const before=read(.75),after=read(3.5)
    drawProjectTempo(pen,[{time:1,bpm:100},{time:3,bpm:140}])
    assert.ok(Math.abs(read(.75)-before)<.02)
    assert.ok(Math.abs(read(3.5)-after)<.02)
    pen.terminate()
}
{
    const {platformHarmony,originLabel,fillMissing,missingHarmony,harmonyOutcome}=await import('../src/flowtu/TimelineHarmony')
    const range={start:100,end:400,area:{start:1,end:3}}
    const tick=(t:number)=>t<=2?t*100:200+(t-2)*200
    const parse=(data:unknown)=>platformHarmony(data,range,tick,'选区')
    const result=parse({detector:'Full',keyDetector:'Scan',tonality:{root:'Bb',mode:'minor'},chords:[
        {label:' Cmaj7 ',start:-1,end:.5},{label:'G7',start:.5,end:1.5},{label:'G/B',start:1.5,end:6},
        ...[' ','N','X'].map(label=>({label,start:0,end:1})),
        ...[[0,0],[.5,.5001],[2,1],[NaN,1],[1,Infinity],[3,4]].map(([start,end])=>({label:'F',start,end}))
    ]})
    assert.deepEqual(result.detected,[{name:'Cmaj7',at:100,end:150},{name:'G7',at:150,end:300},{name:'G/B',at:300,end:400}])
    const collisions=parse({chords:[
        {label:'G/B',start:1.5,end:2},{label:'C',start:.001,end:.2},{label:'F',start:0,end:1},
        {label:'F',start:.5,end:1.1},{label:'G7',start:1,end:1.2},{label:'G7',start:1,end:1.2},
        {label:'G7',start:1.2,end:1.3},{label:'G7',start:1.4,end:1.6}
    ]})
    assert.deepEqual(collisions.detected,[
        {name:'F',at:100,end:200},{name:'G7',at:200,end:260},
        {name:'G7',at:280,end:300},{name:'G/B',at:300,end:400}
    ])
    assert.equal(result.key,'B♭m')
    assert.equal(originLabel(result.chordOrigin!),'选区 · Full')
    assert.equal(originLabel(result.keyOrigin!),'选区 · Scan')
    assert.equal(originLabel(parse({chords:[],tonality:{root:'F'}}).keyOrigin!),'选区 · 平台分析')
    for(const tonality of [null,{root:'not a key'},{root:'C',mode:'unknown'}]){
        const empty=parse({chords:[],tonality})
        assert.equal(empty.key,'')
        assert.equal(empty.chordOrigin,undefined)
        assert.equal(empty.keyOrigin,undefined)
    }
    for(const data of [null,{}, {chords:'G7'},{chords:[null]}])assert.throws(()=>parse(data),/格式异常/)
    const extra=platformHarmony({detector:'Mix',keyDetector:'Mix key',tonality:{root:'D',mode:'major'},
        chords:[{label:'D',start:0,end:2}]},range,tick,'同段合奏')
    const onlyChords=parse({detector:'Lead',tonality:{root:'invalid'},chords:[{label:'G7',start:0,end:2}]})
    const onlyKey=parse({keyDetector:'Lead key',tonality:{root:'B',mode:'minor'},chords:[]})
    assert.equal(missingHarmony(result),undefined)
    assert.equal(missingHarmony(parse({chords:[]})),undefined)
    assert.equal(missingHarmony(onlyKey),'和弦')
    assert.equal(missingHarmony(onlyChords),'调号')
    assert.deepEqual(fillMissing(onlyChords,extra),{
        ...onlyChords,key:'D',keyOrigin:{scope:'同段合奏',engine:'platform',detector:'Mix key'}
    })
    assert.deepEqual(fillMissing(onlyKey,extra),{
        ...onlyKey,detected:[{name:'D',at:100,end:400}],chordOrigin:{scope:'同段合奏',engine:'platform',detector:'Mix'}
    })
    assert.deepEqual(fillMissing(onlyKey,parse({chords:[]})),onlyKey)
    const both=fillMissing(onlyChords,extra)
    const first=harmonyOutcome(both,[],both.detected,1,0,'C')
    assert.equal(first.writeChords,true)
    assert.equal(first.writeKey,true)
    assert.match(first.message,/和弦来自选区 · Lead\n调号 D 来自同段合奏 · Mix key/)
    const same=harmonyOutcome(both,both.detected,[...both.detected],1,0,'D')
    assert.equal(same.writeChords||same.writeKey,false)
    assert.doesNotMatch(same.message,/可撤销/)
    const kept=harmonyOutcome(both,both.detected,undefined,0,1,'')
    assert.equal(kept.writeChords,false)
    assert.equal(kept.writeKey,true)
    assert.match(kept.message,/保留 1 段手改和弦/)
    assert.doesNotMatch(kept.message,/和弦来自/)
    assert.match(harmonyOutcome(onlyChords,[],onlyChords.detected,1,0,'D').message,/原调号已保留/)
}
const service={hasProfile:true, project:p} as never

{
    const {referenceWav}=await import('../src/flowtu/analysis/reference-wav')
    const encode=async(tracks:number[][][])=>{
        const wav=await referenceWav(tracks.length,new AbortController().signal,
            async i=>tracks[i].map(values=>Float32Array.from(values)))
        const view=new DataView(wav)
        assert.equal(view.getUint16(22,true),2)
        assert.equal(view.getUint32(24,true),44100)
        return [...new Int16Array(wav,44)]
    }
    assert.deepEqual(await encode([[[1,-1],[-1,1]]]),[32767,-32767,-32767,32767])
    assert.deepEqual(await encode([[[1,0]]]),[32767,32767,0,0])
    assert.deepEqual(await encode([[[1,0]],[[1,1],[-1,0]]]),[32767,0,16384,0])
    const abort=new AbortController()
    let calls=0
    await assert.rejects(referenceWav(2,abort.signal,async()=>{
        calls++
        abort.abort()
        return [new Float32Array(4)]
    }),{name:'AbortError'})
    assert.equal(calls,1)
}

p.editing.modify(()=>{
    p.api.setBpm(120)
    const unit=p.api.createInstrument(InstrumentFactories.Tape,{name:'参考轨'})
    const sampleId=UUID.generate()
    const audioFileBox=AudioFileBox.create(p.boxGraph,sampleId,b=>{b.fileName.setValue('Test');b.endInSeconds.setValue(10)})
    const sample={uuid:UUID.toString(sampleId),name:'Test',duration:10,bpm:0}
    AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:unit.trackBox,sample,audioFileBox,name:'Original',position:0})
    MetaData.store(p.rootBox,[{name:'Cm7',at:960,end:2880}],chordTrackKey)
},true)
assert.equal(canSeedReference(p,liteTracks(p)[0].clips[0].id),false)
// Pause a real analysis session at the capability check. No rendering or DOM
// engine is needed to exercise invalidation before any audio can be uploaded.
{
    const {createStudioAnalysis}=await import('../src/flowtu/StudioAnalysis')
    const pending:{signal:AbortSignal,finish:(ready?:boolean)=>void}[]=[]
    const notices:string[]=[]
    let editable=true,recording=false,pulses=0
    let onRecording:()=>void
    const isRecording={getValue:()=>recording,subscribe(fn:(value:{getValue:()=>boolean})=>void){
        onRecording=()=>fn(isRecording)
        return {terminate(){}}
    }}
    const project={rootBoxAdapter:p.rootBoxAdapter,tempoMap:p.tempoMap,editing:p.editing,engine:{isRecording}}
    const host={project,hasProfile:true}
    const dialogs=new Set(),controls:{textContent:string}[]=[]
    const element=()=>({
        open:false,classList:{add(){}},setAttribute(){},replaceChildren(){},before(){},after(){},
        append(button:{textContent:string}){controls.push(button)},
        querySelector:()=>element(),showModal(){this.open=true;dialogs.add(this)},
        close(){this.open=false},remove(){dialogs.delete(this)}
    })
    const saved=['document','location','fetch'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)] as const)
    const api=createStudioAnalysis(host as never,{
        selection:()=>({start:0,end:4}),canEdit:()=>editable,tell:(s:string)=>notices.push(s),
        begin:()=>{pulses++;return ()=>{pulses--}}
    } as never)
    try{
        Object.defineProperty(globalThis,'location',{configurable:true,value:{hostname:'localhost'}})
        Object.defineProperty(globalThis,'document',{configurable:true,value:{body:element(),createElement:element}})
        globalThis.fetch=(url,options)=>new Promise(resolve=>{
            assert.equal(url,'/api/e/me/studio/analysis/status')
            pending.push({signal:options!.signal!,finish:(ready=true)=>resolve(Response.json({'chord-analysis':ready}))})
        })
        const start=()=>api.run('analyze-chords')
        const flush=()=>new Promise(resolve=>setTimeout(resolve,0))
        p.editing.modify(()=>{p.api.createInstrument(InstrumentFactories.Tape,{name:'空轨'})},true)
        const empty=liteTracks(p).find(row=>!row.clips.length)!
        for(const trackId of [empty.id,'removed']){
            api.run('analyze-chords',{trackId,start:1,end:3})
            await flush()
            assert.equal(pending.length,0,'empty lane must not probe or upload the audible reference')
            assert.equal(pulses,0)
            api.dispose()
        }
        p.editing.undo()
        for(const invalidate of [
            ()=>api.dispose(),
            ()=>{editable=false;api.validateHarmony()},
            ()=>{host.project={...project};api.validateHarmony()},
            ()=>{recording=true;onRecording()},
            ()=>api.cancelHarmony(),
            ()=>{p.editing.modify(()=>p.api.setBpm(123),true);p.editing.undo()}
        ]){
            start();start()
            assert.equal(pending.length,1)
            const old=pending.shift()!
            invalidate()
            assert.ok(old.signal.aborted)
            assert.equal(pulses,0)
            assert.equal(dialogs.size,0)
            host.project=project;editable=true;recording=false
            start()
            const next=pending.shift()!
            old.finish()
            await flush()
            assert.equal(next.signal.aborted,false)
            assert.equal(dialogs.size,1)
            api.dispose()
            next.finish()
            await flush()
            assert.equal(pulses,0)
        }
        assert.equal(notices.length,5)
        for(const [end,canProbe,canUseLocal] of [[300,true,true],[301,true,false],[600,true,false],[601,false,false]] as const){
            controls.length=0
            api.run('analyze-chords',{start:0,end})
            assert.equal(pending.length,Number(canProbe))
            if(canProbe){
                pending.shift()!.finish(false)
                await flush()
            }
            assert.equal(controls.some(c=>c.textContent?.startsWith('本地基础分析')),canUseLocal)
            api.dispose()
        }
    }finally{
        api.dispose()
        for(const [key,descriptor] of saved)if(descriptor)Object.defineProperty(globalThis,key,descriptor)
        else Reflect.deleteProperty(globalThis,key)
    }
}
{
    const single=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const svc={project:single,hasProfile:true,sampleService:{
        importFile:async({name}:{name:string})=>({name,bpm:0,uuid:UUID.toString(UUID.generate()),duration:10})},
        sampleManager:{getAudioData:async()=>null}} as never
    const sourceId=await importMedia(svc,new File([],'Reference.wav'),{kind:'new'},0)
    assert.ok(canSeedReference(single,sourceId))
    assert.ok(!canSeedReference(single,'foreign'))
    await importMedia(svc,new File([],'New.wav'),{kind:'new',firstTempo:{sourceId,bpm:100,n:4,d:4,onset:.1}},0)
    assert.equal(liteTracks(single).length,2)
    assert.ok(!canSeedReference(single,sourceId))
    assert.equal(tempoAt(single,3840),100)
    assert.ok(Math.abs(single.tempoMap.ppqnToSeconds(pickupInfo(single).first+3840)-2.5)<.001)
    for(const row of liteTracks(single))assert.ok(Math.abs(row.clips[0].end-10)<.001)
    single.editing.undo()
    assert.equal(liteTracks(single).length,1)
    assert.equal(tempoAt(single,3840),120)
    single.terminate()
}
const prev=readChordTrack(p),detected=[{name:'D',at:0,end:3840}]
const merged=mergeChords(prev,detected,0,3840)
{
    const auto={name:'D',at:1920,end:7680,analysis:true}
    const later=[{name:'B',at:3840,end:7680}]
    for(const manual of [{name:'Fm',at:0},{name:'Fm',at:0,end:5760}]){
        for(const start of [0,1920]){
            const result=mergeChords([manual,auto],later,start,7680)
            assert.deepEqual(result.points,[{name:'Fm',at:0,end:1920},{...later[0],analysis:true}])
            assert.equal(result.protectedCount,start===0?1:0)
        }
        assert.deepEqual(mergeChords([manual,auto],[auto],0,7680).points,[manual,auto])
    }
    assert.deepEqual(mergeChords([{name:'F',at:0}],[{name:'A',at:4800,end:5760}],4800,5760).points[0],
        {name:'F',at:0,end:3840})
}
assert.deepEqual(merged.points.map(x=>x.name),['D','Cm7','D'])
assert.equal(merged.protectedCount,1)
assert.deepEqual(mergeChords(prev,detected,0,3840,true).points.map(x=>x.name),['D'])
p.editing.modify(()=>MetaData.store(p.rootBox,merged.points,chordTrackKey),true)
assert.deepEqual(readChordTrack(p),merged.points)
p.editing.undo()
assert.deepEqual(readChordTrack(p),prev)

const ref=liteTracks(p)[0],regions=[ref.clips[0].region]
assert.equal(hasTempoLane(p),false)
const beat={beats:Array.from({length:16},(_,i)=>i*0.625),bpm:96,downbeats:[0,2.5,5,7.5],
    tempos:[{time:0,bpm:96}],meters:[{time:0,numerator:4,denominator:4,beatQuarters:1}]}
const audio={sampleRate:44100,numberOfFrames:441000}
const {curve}=await import('../src/flowtu/analysis/tempo-calibration-map.js')
const offset=curve(p,beat,1920,21120,10,96)
assert.equal(offset.endTick-1920,16*960)
assert.equal(offset.sourceToOutput(10),10)
const referenceChords=[...prev,{at:7680,end:11520,name:'G',analysis:true}]
p.editing.modify(()=>MetaData.store(p.rootBox,referenceChords,chordTrackKey),true)
const result=await prepareCalibration({project:p,service,regions,anchor:0,end:19200,audio,analysis:beat,mode:'follow',signal:new AbortController().signal})
assert.ok(result.clicks.length>=16)
await applyCalibration(result,()=>{})
assert.equal(p.tempoMap.getTempoAt(0),96)
assert.equal(hasTempoLane(p),true)
assert.deepEqual(conductorPoints(p,10),[{sec:0,tick:0,bpm:96,meter:'4/4'}])
assert.deepEqual(readChordTrack(p),[...prev,{at:6144,end:9216,name:'G',analysis:true}])
p.editing.undo()
assert.deepEqual(readChordTrack(p),referenceChords)
assert.equal(p.tempoMap.getTempoAt(0),120)
assert.equal(hasTempoLane(p),false)

// A detector peaking 10ms after every downbeat must not turn the middle ten
// seconds of a 96 BPM source into a 95.91 BPM segment or move the end marker.
const jittered={...beat,beats:beat.beats.map((s,i)=>s+.01+(i%2)*.004),
    downbeats:beat.downbeats.map(s=>s+.01),meters:[{...beat.meters[0],time:.01}]}
const aligned=curve(p,jittered,7680,23040,10,0)
// The waveform editor retains small hand-edited deviations and each beat's
// written duration. Check the resulting project clock as well as undo.
const userGrid={...beat,exactGrid:true,beats:beat.beats.map((s,i)=>s+(i%4===2?.012:0)),beatLengths:beat.beats.map(()=>1)}
const manualPlan=await prepareCalibration({project:p,service,regions,anchor:0,end:19200,audio,analysis:userGrid,mode:'follow',signal:new AbortController().signal})
await applyCalibration(manualPlan,()=>{})
userGrid.beats.forEach((s,i)=>assert.ok(Math.abs(p.tempoMap.ppqnToSeconds(i*960)-s)<.001))
p.editing.undo()
assert.equal(p.tempoMap.getTempoAt(0),120)
assert.deepEqual(aligned.tempos,[{tick:7680,value:96}])
assert.equal(aligned.endTick,23040)
assert.equal(aligned.sourceToTick(5),15360)

// Recorded reference with 100 ms pre-roll at 100 BPM, including 20 ms
// early snare transients. Restore the pre-roll on undo and on re-opening.
const phaseBeats=Array.from({length:17},(_,i)=>.1+.6*i)
const preroll={
    beats:phaseBeats.map((s,i)=>s-(i%4===3?.02:0)),bpm:100,downbeats:phaseBeats.filter((_,i)=>i%4===0),
    tempos:[{time:0,bpm:100}],meters:[{time:.1,numerator:4,denominator:4,beatQuarters:1}]
}
const prep=(analysis:typeof preroll,anchor=0)=>prepareCalibration({project:p,service,regions,anchor,end:anchor+19200,audio,analysis,mode:'follow',signal:new AbortController().signal})
const near=(a:number,b:number,tol=.00001)=>assert.ok(Math.abs(a-b)<tol,'Expected '+b+'; got '+a)
const verifyClicks=(project:typeof p)=>{
    const pickup=pickupInfo(project)
    assert.deepEqual(pickup,{first:120,bars:1})
    const clicks=projectClicks(project,pickup.first,pickup.first+16*960)
    for(const [i,click] of clicks.entries()){
        near(click.time+.1,phaseBeats[i])
        assert.equal(click.accent,i%4===0)
    }
    assert.equal(clicks.length,16)
    const ruler=conductorGrid(project,0,10,100)
    assert.deepEqual(ruler.marks.map(m=>[m.label,Math.round(m.x)]),[['1',10],['2',250],['3',490],['4',730],['5',970]])
    assert.equal(tempoAt(project,pickup.first+1000),100)
    assert.deepEqual(project.timelineBoxAdapter.signatureTrack.signatureAt(pickup.first),[4,4])
}
const lead=await prep(preroll)
near(lead.clicks[1].time,.1)
await applyCalibration(lead,()=>{})
verifyClicks(p)
assert.equal(liteTracks(p)[0].clips[0].start,0)
near(liteTracks(p)[0].clips[0].end,10,.001)
const restored=Project.load(env,p.toArrayBuffer() as ArrayBuffer)
verifyClicks(restored)
restored.terminate()
p.editing.undo()
assert.deepEqual(pickupInfo(p),{first:0,bars:0})
assert.equal(hasTempoLane(p),false)
// The example imports all tracks in one undo step. In particular the section
// following the pickup must start at the same source second as the ruler.
{
    const {openNightFerry}=await import('../src/flowtu/NightFerry')
    const demo=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const previous=globalThis.fetch
    globalThis.fetch=async()=>new Response(new Uint8Array(1))
    const demoService={project:demo,hasProfile:true,sampleService:{
        importFile:async({name}:{name:string})=>({name,bpm:0,uuid:UUID.toString(UUID.generate()),duration:name.includes('扩写')?48.264:38.184})},
        sampleManager:{getAudioData:async()=>null},profile:{updateMetaData(){}},timeline:{range:{showUnitInterval(){}}}}
    try{await openNightFerry(demoService as never,new AbortController().signal)}
    finally{globalThis.fetch=previous}
    const checkSong=()=>{
        const rows=liteTracks(demo)
        assert.equal(rows.length,8)
        assert.deepEqual(rows.filter(r=>!r.unit.box.mute.getValue()).map(r=>r.label),['吉他 C · 切分','鼓组','贝斯','电钢琴'])
        for(const r of rows){
            const extended=r.label.includes('扩写')
            const expected=extended?[0,38.18375]:/^吉他 [BC]/.test(r.label)?[0,9.7,19.3]:[0]
            assert.equal(r.clips.length,expected.length)
            for(const [i,c] of r.clips.entries()){
                near(c.start,expected[i])
                near(c.region.box.waveformOffset.getValue(),c.start)
                assert.equal(c.region.loopOffset,0)
                near(c.end,expected[i+1]??(extended?48.264:38.184))
                if(i>0)assert.ok(r.clips[i-1].end<=c.start)
            }
        }
        verifyClicks(demo)
    }
    checkSong()
    assert.ok(demo.editing.undo())
    assert.equal(liteTracks(demo).length,0)
    assert.equal(hasTempoLane(demo),false)
    assert.ok(demo.editing.redo())
    checkSong()
    demo.terminate()
}
p.editing.modify(()=>{assert.equal(seedSongTempo(p,100,.1),120)},true)
verifyClicks(p)
const {musicContext,musicHarmony}=await import('../src/flowtu/generation-audio')
assert.equal(musicContext(p,{start:0,end:10},0,true).bpm,100)
assert.ok(musicHarmony(p,0,10).startsWith('Meter 4/4.'))
const {Snapping}=await import('../src/ui/timeline/Snapping')
const {TimelineRange}=await import('@opendaw/studio-core')
const snap=new Snapping(new TimelineRange())
snap.registerSignatureTrackAdapter(p.timelineBoxAdapter.signatureTrack)
snap.index=snap.units.findIndex(u=>u.name==='1/4')
assert.equal(snap.round(960),1080)
assert.equal(snap.ceil(130),1080)
assert.equal(snap.floor(1150),1080)
assert.equal(nearestTempoBeat(p,3899),3960)
snap.terminate()
editTempoPoint(p,3960,92)
assert.equal(tempoAt(p,3959),100)
assert.equal(tempoAt(p,3960),92)
editTempoPoint(p,3960,80,4920)
assert.equal(tempoAt(p,3960),100)
assert.equal(tempoAt(p,4920),80)
assert.equal(tempoEvent(p,3960),undefined)
assert.throws(()=>removeTempoPoint(p,120),/首拍/)
assert.throws(()=>editTempoPoint(p,120,96,300),/首拍/)
assert.throws(()=>editTempoPoint(p,120,0),/BPM/)
editTempoPoint(p,120,100,120,true)
near(tempoAt(p,2520),90)
removeTempoPoint(p,4920)
assert.equal(tempoAt(p,4920),100)
p.editing.undo()
near(tempoAt(p,2520),90)
p.editing.undo()
assert.equal(tempoAt(p,2520),100)
p.editing.undo()
assert.equal(tempoAt(p,3960),92)
p.editing.undo()
verifyClicks(p)
const again=await prep({...preroll,meters:[],downbeats:[]})
await applyCalibration(again,()=>{})
verifyClicks(p)
p.editing.undo()
p.editing.undo()
// Beats before a downbeat are pickups; the first bar and all later accents
// must agree even when a clip starts on an off-grid, nonzero timeline tick.
const pickup={...preroll,downbeats:phaseBeats.filter((_,i)=>i%4===2)}
for(const anchor of [0,1920,7680,9722]){
    const take=await prep(pickup,anchor)
    const time=p.tempoMap.ppqnToSeconds(anchor)
    await applyCalibration(take,()=>{})
    const track=p.timelineBoxAdapter.signatureTrack
    const firstBar=take.map.firstBar
    assert.equal(track.floorToBar(firstBar),firstBar)
    near(p.tempoMap.ppqnToSeconds(firstBar),time+1.3)
    near(p.tempoMap.ppqnToSeconds(firstBar+3840),time+3.7)
    const clicks=projectClicks(p,firstBar,firstBar+7680)
    assert.deepEqual(clicks.filter(t=>t.accent).map(t=>Math.round(t.time*1000)),[0,2400])
    p.editing.undo()
}
const {withFirstDownbeat}=await import('../src/flowtu/analysis/tempo-pickup.js')
const corrected=withFirstDownbeat(preroll,.725,10)
near(corrected.beats[0],.125)
near(corrected.downbeats[0],.725)
assert.throws(()=>withFirstDownbeat(preroll,-1,10))
assert.equal(preroll.downbeats[0],.1)
const shifted=await prep(corrected)
await applyCalibration(shifted,()=>{})
near(p.tempoMap.ppqnToSeconds(shifted.map.firstBar),.725)
near(p.tempoMap.ppqnToSeconds(shifted.map.firstBar+3840),3.125)
p.editing.undo()
const unknown=await prep({...preroll,meters:[],downbeats:[]})
await applyCalibration(unknown,()=>{})
verifyClicks(p)
p.editing.undo()

const {setMeterPoint}=await import('../src/ui/timeline/tracks/primary/conductor-points')
const oldClock=conductorPoints(p,10,false)
setMeterPoint(p,7680,6,8)
assert.deepEqual(conductorPoints(p,10,false).map(q=>q.tick),oldClock.map(q=>q.tick))
const sixGrid=conductorGrid(p,4,6,100).pulses.filter(q=>q.bar===3)
assert.deepEqual(sixGrid.map(q=>q.beat),[1,2,3,4,5,6])
moveGridPulse(p,8160,4.32,false)
near(p.tempoMap.ppqnToSeconds(8160),4.32)
near(p.tempoMap.ppqnToSeconds(8640),4.5)
assert.deepEqual(p.timelineBoxAdapter.signatureTrack.signatureAt(8160),[6,8])
p.editing.undo()
moveGridPulse(p,7680,4.2,true)
near(p.tempoMap.ppqnToSeconds(7680),4.2)
near(p.tempoMap.ppqnToSeconds(10560),5.5)
p.editing.undo()
const unknownWithExistingMeter=await prep({...preroll,meters:[],downbeats:[]})
await applyCalibration(unknownWithExistingMeter,()=>{})
assert.deepEqual(p.timelineBoxAdapter.signatureTrack.signatureAt(7800),[6,8])
const eighths=projectClicks(p,7800,7800+2880)
assert.deepEqual(eighths.map(click=>Math.round(click.time*1000)),[0,300,600,900,1200,1500])
assert.equal(eighths.filter(click=>click.accent).length,1)
const nativeSix=projectGrid(p,7800,7800+2880,pickupInfo(p))
assert.deepEqual(nativeSix.beats,eighths.map(c=>c.time))
assert.deepEqual(nativeSix.downbeats,[0])
assert.deepEqual(nativeSix.meters[0].groups,[1,1,1,1,1,1])
assert.equal(nativeSix.meters[0].beatQuarters,.5)
assert.equal(nativeSix.firstBeat,1)
assert.equal(nativeSix.firstBar,3)
p.editing.undo()
p.editing.undo()
// A recording imported between native note subdivisions keeps its exact
// start time when regridded and never loses the first 100 ms of material.
p.editing.modify(()=>{regions[0].position=9722},true)
const absoluteStart=liteTracks(p)[0].clips[0].start
const shiftedClip=await prep(preroll,9722)
await applyCalibration(shiftedClip,()=>{})
near(liteTracks(p)[0].clips[0].start,absoluteStart)
near(liteTracks(p)[0].clips[0].end,absoluteStart+10,.001)
near(p.tempoMap.ppqnToSeconds(shiftedClip.map.firstBar),absoluteStart+.1)
p.editing.undo()
p.editing.undo()
// 2 bars at 120 BPM in 4/4, then 2 bars at 60 BPM in 3/4.
p.editing.modify(()=>{
    const unit=p.api.createInstrument(InstrumentFactories.Tape,{name:'第二轨'})
    const sampleId=UUID.generate()
    const file=AudioFileBox.create(p.boxGraph,sampleId,b=>{b.fileName.setValue('Test B');b.endInSeconds.setValue(2)})
    const sample={uuid:UUID.toString(sampleId),name:'Test B',duration:2,bpm:0}
    AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph,targetTrack:unit.trackBox,sample,audioFileBox:file,name:'Original B',position:9600})
},true)
const changes={
    beats:[0,.5,1,1.5,2,2.5,3,3.5,4,5,6,7,8,9],bpm:120,downbeats:[0,2,4,7],
    tempos:[{time:0,bpm:120},{time:4,bpm:60}],
    meters:[{time:0,numerator:4,denominator:4,beatQuarters:1},{time:4,numerator:3,denominator:4,beatQuarters:1}]
}
const variable=await prepareCalibration({project:p,service,regions,anchor:0,end:19200,audio,analysis:changes,mode:'follow',signal:new AbortController().signal})
await applyCalibration(variable,()=>{})
assert.equal(liteTracks(p)[1].clips[0].region.position,8640)
assert.equal(liteTracks(p)[1].clips[0].start,5)
const points=conductorPoints(p,10)
assert.deepEqual(points.map(v=>[v.tick,v.bpm,v.meter]),[[0,120,'4/4'],[7680,60,'3/4']])
assert.deepEqual(conductorGrid(p,0,9.9,100).marks.map(m=>[m.label,Math.round(m.x)]),[['1',0],['2',200],['3',400],['4',700]])
assert.deepEqual(projectClicks(p,0,13440).filter(t=>t.accent).map(t=>t.time),[0,2,4,7])
{
    const loaded=projectGrid(p,0,13440,pickupInfo(p))
    assert.deepEqual(loaded.beats,changes.beats)
    assert.deepEqual(loaded.downbeats,changes.downbeats)
    assert.deepEqual(loaded.tempos,changes.tempos)
    assert.deepEqual(loaded.meters.map(({groups,...meter})=>meter),changes.meters)
    // Clip starts 120 ticks after beat 2 of bar 2. Keep the real first
    // visible pulse and the following meter change at their native positions.
    const anchor=4920
    const part=projectGrid(p,anchor,13440,pickupInfo(p))
    assert.equal(part.firstBeat,3)
    assert.equal(part.firstBar,2)
    assert.equal(part.leadTicks,840)
    const t0=p.tempoMap.ppqnToSeconds(anchor)
    assert.deepEqual(part.beats,changes.beats.slice(6).map(t=>t-t0))
    assert.deepEqual(part.downbeats,[4-t0,7-t0])
    const ticks=curve(p,{...part,exactGrid:true,beatLengths:part.beats.map(()=>1),
        projectLead:part.leadTicks,meters:part.meters.slice(1)},anchor,13440,10-t0,0)
    assert.equal(ticks.outputAnchor,anchor)
    assert.equal(ticks.grid[0].tick,5760)
    assert.equal(ticks.firstBar,7680)
    assert.deepEqual(ticks.meters,[{tick:7680,n:3,d:4}])
    // The first pulse is a partial beat from the clip's start. The final
    // partial beat crosses a tempo change, so keep its actual end tick.
    const end=12960
    updateBpm(p,12720,90)
    const clip=projectGrid(p,anchor,end,pickupInfo(p))
    const duration=p.tempoMap.intervalToSeconds(anchor,end)
    const warp=curve(p,{...clip,exactGrid:true,keepProjectLength:true,projectLead:clip.leadTicks,
        beatLengths:clip.beats.map(()=>1),meters:clip.meters.slice(1)},anchor,end,duration,96)
    assert.equal(warp.outputAnchor,anchor)
    assert.equal(warp.endTick,end)
    assert.deepEqual(warp.tempos,[{tick:anchor,value:96}])
    assert.deepEqual(warp.meters,[{tick:7680,n:3,d:4}])
    near(warp.sourceToOutput(clip.beats[0]),840/960*60/96)
    near(warp.sourceToOutput(duration),(end-anchor)/960*60/96)
    // A local Warp must not relocate the head to a representable pickup bar.
    const local=curve(p,{...clip,exactGrid:true,projectLead:null,beatLengths:clip.beats.map(()=>1)},
        anchor+17,end,duration,96,0,true)
    assert.equal(local.outputAnchor,anchor+17)
    assert.equal(local.sourceToOutput(0),0)
    assert.deepEqual(local.meters,[])
    let checked=false,committed=false
    await applyCalibration({project:p,service,map:local,options:{audioOnly:true},
        staged:{apply(){assert.ok(checked);committed=true}}},()=>{checked=true})
    assert.ok(committed)
    assert.deepEqual(projectGrid(p,anchor,end,pickupInfo(p)),clip)
    p.editing.undo()
}
assert.equal(tempoAt(p,7679),120)
assert.equal(tempoAt(p,7680),60)
updateBpm(p,10560,90)
assert.equal(tempoAt(p,10400),60)
assert.equal(tempoAt(p,10560),90)
assert.equal(tempoAt(p,0),120)
p.editing.undo()
assert.equal(tempoAt(p,10560),60)
p.editing.undo()
assert.equal(hasTempoLane(p),false)
assert.deepEqual(p.timelineBoxAdapter.signatureTrack.signatureAt(7680),[4,4])
assert.equal(liteTracks(p)[1].clips[0].region.position,9600)
p.editing.undo()

const midiEvents=[0,192,33,0,144,36,110,96,128,36,0,0,192,4,0,144,60,100,0,153,38,100,96,128,60,0,0,137,38,0,0,255,47,0]
const midi=new Uint8Array([77,84,104,100,0,0,0,6,0,0,0,1,0,96,77,84,114,107,0,0,0,midiEvents.length,...midiEvents])
const parts=readMidi(midi.buffer)
assert.deepEqual(parts.voices.map(v=>[v.program,v.isDrum]),[[33,false],[4,false],[0,true]])
assert.equal(parts.duration,1920)
assert.equal(parts.notes.length,3)
assert.deepEqual(guessInstrument('电钢琴'),{program:4,isDrum:false})
assert.equal(instrumentPreset({program:87,isDrum:true}).bank,128)
assert.equal(guessInstrument('古典吉他')?.program,24)
assert.equal(guessInstrument('electric guitar')?.program,27)
assert.equal(guessInstrument('指弹贝斯')?.program,33)
assert.equal(guessInstrument('大提琴')?.program,42)
const transcription=transcribedVoices(p,960,1920,[{name:'B',program:33,isDrum:false,notes:[{pitch:33,velocity:100,start:.25,duration:1}]}])
assert.equal(transcription[0].notes[0].duration,480)

// Exercise the real box graph, replacing only browser storage (OPFS).
Reflect.set(SoundfontStorage,'get',()=>({list:async()=>[{uuid:'15ec10b0-6095-4ef3-9561-c13c6c72b9a2',name:'TimGM6mb'}]}))
const regionId=await importMedia(service,new File([midi],'channels.mid'),{kind:'new',below:ref.id},3840)
const tracks=liteTracks(p)
assert.equal(tracks.length,4)
assert.equal(tracks[1].clips[0].id,regionId)
for(const [i,voice] of parts.voices.entries()){
    const track=tracks[i+1]
    assert.equal(track.clips[0].region.position,3840)
    const device=track.unit.input.adapter().unwrap().box
    assert.ok(device instanceof SoundfontDeviceBox)
    assert.equal(device.presetIndex.getValue(),instrumentPreset(voice).index)
    assert.equal(UUID.toString(device.file.targetAddress.unwrap().uuid),instrumentPreset(voice).font.uuid)
}
p.editing.undo()
assert.equal(liteTracks(p).length,1)
const unit=p.editing.modify(()=>p.api.createInstrument(InstrumentFactories.Vaporisateur,{name:'贝斯'}).audioUnitBox,true).unwrap()
await autoMatchInstrument(p,unit,'贝斯',()=>{})
assert.ok(liteTracks(p)[1].unit.input.adapter().unwrap().box instanceof SoundfontDeviceBox)
p.editing.undo()
assert.ok(!(liteTracks(p)[1].unit.input.adapter().unwrap().box instanceof SoundfontDeviceBox))
p.terminate()
console.log('STUDIO_ANALYSIS_OK')
