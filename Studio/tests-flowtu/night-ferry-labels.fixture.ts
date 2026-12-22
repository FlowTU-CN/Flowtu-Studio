import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {ProjectSkeleton,MetaData,InstrumentFactories}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')

const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:(uuid:unknown)=>({uuid,soundfont:Option.None,state:{type:'loaded'},subscribe:()=>Terminable.Empty})}
} as never
const {openNightFerry}=await import('../src/flowtu/NightFerry')
const {nightCopy,nightLabelsKey}=await import('../src/flowtu/NightFerryDemo')
const {displayNames,markSystemTrack,clearTrackLabel}=await import('../src/flowtu/NightFerryLabels')
const {setStudioLanguage}=await import('../src/flowtu/studio-language')
const {readChordTrack}=await import('../src/flowtu/StudioChordTrack')
const project=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
let title=''
const service={project,hasProfile:true,profile:{updateMetaData:(_key:string,v:string)=>title=v},
    timeline:{range:{showUnitInterval(){}}},sampleManager:{getAudioData(){}},
    sampleService:{importFile:async({name}:{name:string})=>({name,duration:38.5,bpm:0,uuid:UUID.toString(UUID.generate())})}
} as never
// Use a real openDAW graph and synthetic sample metadata. No network, device or credentials.
globalThis.fetch=async()=>new Response(new Uint8Array(1))
await openNightFerry(service,new AbortController().signal,undefined,'arrange','zh-CN')
const section=readChordTrack(project,'flowtu:timeline:Arrangement:v1')[0]
const rows=liteTracks(project)
const originals=MetaData.read(project.rootBox,nightLabelsKey)
assert.equal(title,'夜航')
for(const [id,copy] of Object.entries(nightCopy)){
    setStudioLanguage(id as keyof typeof nightCopy)
    const label=displayNames(project)
    assert.equal(label('project',title),copy.title)
    assert.equal(label('section:'+section.at,section.name),copy.title)
    assert.equal(label('section:99999',section.name),section.name)
    assert.equal(label('project','My  夜航 $1'),'My  夜航 $1')
    const expected=[copy.guitar,copy.drums,copy.bass,copy.piano]
    assert.deepEqual(rows.map(row=>label(row.id,row.label)),expected)
    assert.deepEqual(rows.map(row=>label(row.id,row.label,'en')),['Guitar','Drums','Bass','Piano'])
    assert.deepEqual(rows.map(({clips:[clip]})=>label(clip.id,clip.region.box.label.getValue()||clip.region.label)),expected)
    assert.deepEqual(liteTracks(project).map(row=>row.label),['吉他','鼓组','贝斯','钢琴'])
    assert.equal(label('unrelated','吉他'),'吉他')
    assert.deepEqual(MetaData.read(project.rootBox,nightLabelsKey),originals)
}
setStudioLanguage('en')
const copy=project.copy()
const fromCopy=displayNames(copy)
assert.equal(fromCopy('project',title),'Night Ferry')
assert.deepEqual(liteTracks(copy).map(row=>fromCopy(row.id,row.label)),['Guitar','Drums','Bass','Piano'])
copy.terminate()
project.editing.modify(()=>{
    rows[0].unit.input.label='钢琴'
    rows[0].clips[0].region.box.label.setValue('贝斯')
},true)
const [renamed]=liteTracks(project)
const display=displayNames(project)
assert.equal(display(renamed.id,renamed.label),'钢琴')
assert.equal(display(renamed.clips[0].id,renamed.clips[0].region.box.label.getValue()),'贝斯')
project.editing.undo()
assert.equal(display(rows[0].id,liteTracks(project)[0].label),'Guitar')
assert.equal(display(rows[0].clips[0].id,rows[0].clips[0].region.box.label.getValue()),'Guitar')
// The same text on a manually named track and a factory track has different provenance.
const {caption}=await import('../src/flowtu/workbench-copy')
const defaults=['配音','Guitar','Bass','Vocals','音频轨']
const studio=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
setStudioLanguage('zh-CN')
studio.editing.modify(()=>{
    for(const key of [...defaults,'配音']){
        const name=caption(key)
        const {trackBox,instrumentBox}=studio.api.createInstrument(InstrumentFactories.Tape,{name})
        markSystemTrack(studio,UUID.toString(trackBox.address.uuid),key,instrumentBox.label.getValue())
    }
    studio.api.createInstrument(InstrumentFactories.Tape,{name:'User'}).instrumentBox.label.setValue('配音')
},true)
const visible=()=>liteTracks(studio).map(row=>displayNames(studio)(row.id,row.label))
const zh=['配音','吉他','贝斯','人声','音频轨','配音 2','配音']
const english=['Voiceover','Guitar','Bass','Vocals','Audio Track','Voiceover 2','配音']
assert.deepEqual(visible(),zh)
setStudioLanguage('en')
assert.deepEqual(visible(),english)
const studioCopy=studio.copy()
const copyLabel=displayNames(studioCopy)
assert.deepEqual(liteTracks(studioCopy).map(row=>copyLabel(row.id,row.label)),english)
studioCopy.terminate()
const voice=liteTracks(studio)[0]
studio.editing.modify(()=>{
    clearTrackLabel(studio,voice.id)
    voice.unit.input.label='配音'
},true)
assert.equal(visible()[0],'配音')
studio.editing.undo()
assert.equal(visible()[0],'Voiceover')
studio.editing.undo()
assert.equal(liteTracks(studio).length,0)
studio.editing.redo()
assert.deepEqual(visible(),english)
for(const id of Object.keys(nightCopy)){
    setStudioLanguage(id as keyof typeof nightCopy)
    assert.deepEqual(visible(),[...defaults.map(key=>caption(key)),caption('配音')+' 2','配音'])
}
// Migrate only the visible action token of a system-owned take.
const partNames=['Guitar · 新增独奏轨 · 1','Guitar · 叠加声部 · 2','Guitar · 提取单轨 · 3','Guitar · 添加并提取声部 · 4','Mureka · 新增独奏轨 · 5']
studio.editing.modify(()=>{
    partNames.forEach((key,i)=>markSystemTrack(studio,'test-part-'+i,key,key))
},true)
const trackName=displayNames(studio)
assert.deepEqual(partNames.map((name,i)=>trackName('test-part-'+i,name,'en')),
    ['Guitar · Generate Stem · 1','Guitar · Add · 2','Guitar · Isolate · 3','Guitar · Add & Isolate · 4',caption(partNames[4],'en')])
assert.equal(trackName('user-defined',partNames[1],'en'),partNames[1])
assert.equal(trackName('test-part-1','用户 · 叠加声部 · 2','en'),'用户 · 叠加声部 · 2')
const {createStudioMidi}=await import('../src/flowtu/StudioMidi')
const text='Create a simple MIDI bass line in eighth notes for 12 bars, following the chords.'
setStudioLanguage('zh-CN')
const result=createStudioMidi(project,{trackId:rows[0].id,start:9.7,end:19.3},text)
const result2=createStudioMidi(project,{trackId:rows[0].id,start:9.7,end:19.3},text)
setStudioLanguage('en')
for(const [index,{selection}] of [result,result2].entries()){
    const generated=liteTracks(project).find(r=>r.id===selection.trackId)!
    const clip=generated.clips[0]
    const labels=displayNames(project)
    assert.equal(labels(generated.id,generated.label),'Bass · MIDI'+(index?' 2':''))
    assert.equal(labels(clip.id,clip.region.label),'Bass · MIDI')
}
const {importMedia}=await import('../src/flowtu/media-import')
const wav=new File(['test'],'贝斯 · 3.wav',{type:'audio/wav'})
const generatedId=await importMedia(service,wav,{kind:'new',systemTitle:'Bass · 3'},0)
const manualId=await importMedia(service,wav,{kind:'new'},0)
assert.equal(displayNames(project)(generatedId,'贝斯 · 3'),'Bass · 3')
assert.equal(displayNames(project)(manualId,'贝斯 · 3'),'贝斯 · 3')

// Run the live title controller against real native audio and MIDI units.
// Only the button and text field are substituted here.
const {installTrackTitle}=await import('../src/flowtu/TrackTitle')
const {midiTrackName}=await import('../src/flowtu/track-name')
const {studioMelody}=await import('../src/flowtu/StudioMidi')
const {setTimelineSelection,getAudioRange}=await import('../src/flowtu/timeline-selection')
const hum=studioMelody(project,{start:0,end:2},[{from:0,until:1,pitch:62,velocity:.8}],'hum').write(project)
setTimelineSelection(project,{start:30,end:480},rows[0].track)
const range=getAudioRange(project),selection=project.regionSelection.selected()
const doc=new EventTarget()
class Control extends EventTarget {
    ownerDocument=doc
    isConnected=false
    value=''
    selected=false
    setAttribute(){}
    focus(){}
    select(){this.selected=true}
    replaceWith(next:Control){this.isConnected=false;next.isConnected=true;current=next}
}
let current:Control
Object.assign(doc,{createElement:()=>new Control()})
const mouse=(detail:number)=>({detail,stopPropagation(){},preventDefault(){}} as MouseEvent)
for(const id of [generatedId,result.selection.clipId,hum.selection.clipId]){
    const find=()=>liteTracks(project).find(row=>row.clips.some(c=>c.id===id))!
    const row=find(),device=row.unit.label,clipName=row.clips[0].region.label
    const shown=()=>displayNames(project)(row.id,find().label)
    const original=shown()
    let canEdit=true
    current=new Control()
    current.isConnected=true
    const button=current as unknown as HTMLButtonElement
    const editor=installTrackTitle(button,project,row,{
        canEdit:()=>canEdit,hasSelection:()=>true,focus:()=>assert.fail('renaming changed the selected track'),
        attempt:action=>action()
    })
    const input=()=>current as unknown as HTMLInputElement
    const press=(key:string,isComposing=false)=>input().onkeydown!({key,isComposing,stopPropagation(){},preventDefault(){}} as KeyboardEvent)
    const open=()=>{
        button.onclick!(mouse(1) as PointerEvent)
        button.onclick!(mouse(2) as PointerEvent)
        button.ondblclick!(mouse(2))
        assert.equal(input().value,original)
        assert.ok(current.selected)
    }
    open()
    input().value='未完成'
    input().dispatchEvent(new Event('compositionstart'))
    press('Enter')
    input().dispatchEvent(new Event('compositionend'))
    press('Enter',true)
    press('Escape')
    assert.equal(shown(),original)
    open()
    input().value='   '
    input().onblur!({} as FocusEvent)
    assert.equal(shown(),original)
    open()
    input().value='禁止改动'
    canEdit=false
    press('Enter')
    editor.edit()
    assert.ok(button.isConnected)
    assert.equal(shown(),original)
    canEdit=true
    open()
    input().value='  配音  '
    if(id===generatedId)input().onblur!({} as FocusEvent)
    else press('Enter')
    assert.equal(shown(),'配音')
    assert.equal(row.clips[0].region.label,clipName)
    if(id!==generatedId){
        assert.equal(midiTrackName(row.unit.box),'配音')
        assert.equal(row.unit.label,device)
    }
    assert.equal(getAudioRange(project),range)
    assert.deepEqual(project.regionSelection.selected(),selection)
    project.editing.undo()
    assert.equal(shown(),original)
    project.editing.redo()
    assert.equal(shown(),'配音')
    const reloaded=Project.load(env,project.toArrayBuffer() as ArrayBuffer)
    assert.equal(liteTracks(reloaded).find(track=>track.id===row.id)?.label,'配音')
    reloaded.terminate()
    editor.terminate()
}
console.log('NIGHT_LABELS_OK')
