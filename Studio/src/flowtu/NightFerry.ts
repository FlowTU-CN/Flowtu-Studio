import {AudioContentFactory} from '@opendaw/studio-core'
import {InstrumentFactories,MetaData} from '@opendaw/studio-adapters'
import {AudioFileBox} from '@opendaw/studio-boxes'
import {PPQN} from '@opendaw/lib-dsp'
import {Progress,UUID} from '@opendaw/lib-std'
import type {StudioService} from '../service/StudioService'
import {assignStudioTint} from './StudioPalette'
import {seedSongTempo,songKeyId} from './StudioConductor'
import {chordTrackKey} from './StudioChordTrack'
import {liteTracks} from './lite-track-edit'
import {setWorkArea} from './work-area'
import {seekTimeline} from './timeline-seek'
import {takeRegion} from './scoring-model'
import {nightCopy,nightLabelsKey,type NightVersion} from './NightFerryDemo'
import {audioOriginKey} from './music-separation'
import type {StudioLanguage} from './studio-language'

// A, B and C share exactly one rhythm section. Each guitar is a full take to
// make M/S comparisons reversible and keep the before/after phrases editable.
const sources=[
    {file:'comp2',title:'吉他 C · 切分',gain:-6.5,play:true,cut:true},
    {file:'guitar',title:'吉他 A · 原轨',gain:-6.5},
    {file:'comp',title:'吉他 B · 留白',gain:-6.5,cut:true},
    {file:'drums',title:'鼓组',gain:-3.5,play:true},
    {file:'bass',title:'贝斯',gain:-3.5,play:true},
    {file:'isolate',title:'电钢琴',gain:-11.5,play:true},
    {file:'song',title:'夜航 · 原曲',gain:-2},
    {file:'extend',title:'夜航 · 扩写',gain:-2}
]

// All three versions share the same Mureka stems. 0.76 is the gain of the published audition.
const releaseGain=20*Math.log10(.76)
const lockedSources:typeof sources=[
    {file:'glock',title:'吉他 · 修正后 B7',gain:releaseGain,play:true,cut:true},
    {file:'gbefore',title:'吉他 · 修正前 Bm7',gain:releaseGain,cut:true},
    {file:'gpunch',title:'吉他 · 只修两拍',gain:releaseGain,cut:true},
    {file:'mdrums',title:'鼓组',gain:releaseGain,play:true},
    {file:'mbass',title:'贝斯',gain:releaseGain,play:true},
    {file:'mkeys',title:'钢琴',gain:releaseGain,play:true},
    ...sources.slice(-2)
]

// Native clip durations are Float32 seconds. Round toward the earlier edge
// so a sub-sample excess never registers as an overlapping take on reload.
function durationBeforeCut(seconds:number){
    const value=new Float32Array([seconds])
    if(value[0]>seconds)new Uint32Array(value.buffer)[0]--
    return value[0]
}

export async function openNightFerry(service:StudioService,signal:AbortSignal,onReady?:(ready:number,total:number)=>void,
                                     version:NightVersion|boolean='redraw',language:StudioLanguage='zh-CN',canCommit=()=>true){
    const producer=version==='producer',locked=version==='lock'||version===true
    const fullMix=version==='console'
    const arrange=version==='arrange'||fullMix||producer,copy=nightCopy[language]
    const project=service.project
    const projectTitle=fullMix?copy.title+' · Mix':producer?copy.title+' · GPT':arrange?copy.title:locked?'夜航 · 第 8 小节 B7':'夜航 · 吉他重绘'
    const intact=()=>service.hasProfile&&service.project===project&&!liteTracks(project).length&&canCommit()
    if(!intact())throw Error(copy.changed)
    let ready=0
    // The tutorial uses only the audible mix of the B7 comparison. Do not
    // import muted alternate takes or append silence beyond the end of the song.
    const playlist:typeof sources=arrange?[
        {file:'glock',title:copy.guitar,gain:releaseGain,play:true},
        {file:'mdrums',title:copy.drums,gain:releaseGain,play:true},
        {file:'mbass',title:copy.bass,gain:releaseGain,play:true},
        {file:'mkeys',title:copy.piano,gain:releaseGain,play:true}
    ]:locked?lockedSources:sources
    const media=import.meta.env.BASE_URL+'flowtu-simple/night-'
    const total=playlist.length+(producer?1:0)
    // Load the audition candidate only for this explicit demo link. Never send a generation request
    // or import either full-song A/B reference into the project.
    const [samples,print]=await Promise.all([
        Promise.all(playlist.map(async row=>{
            const response=await fetch(media+row.file+'.mp3',{signal})
            if(!response.ok)throw Error(copy.retry)
            const sample=await service.sampleService.importFile({name:row.title,bpm:0,arrayBuffer:await response.arrayBuffer(),progressHandler:Progress.Empty})
            await service.sampleManager.getAudioData(UUID.parse(sample.uuid))
            onReady?.(++ready,total)
            return {...row,sample}
        })),
        producer?Promise.all([
            import('./ProducerInsert'),
            fetch(media+'producer-excerpt.wav',{signal}).then(async response=>{
                if(!response.ok)throw Error(copy.retry)
                const audio=await service.audioContext.decodeAudioData(await response.arrayBuffer())
                if(audio.numberOfChannels!==2||Math.abs(audio.duration-9.6)>2/audio.sampleRate)throw Error(copy.retry)
                onReady?.(++ready,total)
                return audio
            })
        ]):undefined
    ]).finally(()=>{onReady=undefined})
    // Load the same native controls verified in the global console run before
    // checking the empty-project gate for the last time.
    const mixTools=fullMix?await import('./ProducerChannels'):undefined
    const mixer=fullMix?await import('./ProducerGlobal'):undefined
    signal.throwIfAborted()
    if(!intact())throw Error(copy.changed)
    // The clock observes native tempo changes at the end of a transaction.
    // Commit the pickup before slicing audio, but seal both edits together.
    project.editing.mark()
    const first=project.editing.modify(()=>seedSongTempo(project,100,.1),false).unwrap()
    const importTracks=()=>{
        MetaData.store(project.rootBox,'Em',songKeyId)
        const bar=(index:number)=>first+index*PPQN.Bar
        const punch=locked?bar(7.5):bar(4)
        const clock=project.tempoMap
        const extension=Math.round(clock.secondsToPPQN((samples.find(s=>s.file==='song')??samples[0]).sample.duration))
        const chords=['Em7','Em7','Am7','B7','Em7','D','Am7','B7']
        const changes=Array.from({length:32},(_,i)=>({name:chords[i%8],at:bar(i/2),end:bar((i+1)/2),analysis:true}))
        for(let i=changes.length-1;i>0;i--)if(changes[i-1].name===changes[i].name){
            changes[i-1].end=changes[i].end;changes.splice(i,1)
        }
        if(!arrange)changes.push({name:'Em7',at:bar(16),end:bar(20),analysis:true})
        MetaData.store(project.rootBox,changes,chordTrackKey)
        const sections=arrange?[{at:first,name:copy.title}]:
            [{at:first,name:'夜航'},{at:punch,name:locked?'B7 修正':'吉他重绘'},{at:bar(8),name:'回到原轨'},{at:extension,name:'扩写'}]
        MetaData.store(project.rootBox,sections,'flowtu:timeline:Arrangement:v1')
        const originals:Record<string,string>={project:projectTitle}
        for(const {at,name} of sections)originals['section:'+at]=name
        let selected=''
        for(const {file,title,sample,gain,play,cut} of samples){
            const unit=project.api.createInstrument(InstrumentFactories.Tape,{name:title})
            originals[UUID.toString(unit.trackBox.address.uuid)]=title
            assignStudioTint(project,unit.audioUnitBox)
            unit.audioUnitBox.volume.setValue(gain)
            unit.audioUnitBox.mute.setValue(!play)
            const uuid=UUID.parse(sample.uuid)
            const audioFileBox=project.boxGraph.findBox<AudioFileBox>(uuid).unwrapOrElse(()=>
                AudioFileBox.create(project.boxGraph,uuid,b=>{b.fileName.setValue(title);b.endInSeconds.setValue(sample.duration)}))
            // Keep the actual stem source across save / reopen. The corrected
            // guitar uses a Mureka stem with a short Lyria repair.
            const mureka=['glock','gbefore','gpunch','mdrums','mbass','mkeys'].includes(file)
            MetaData.store(audioFileBox,mureka?'mureka-instrument':'lyria-instrument',audioOriginKey)
            project.keepSampleInStorage(uuid)
            // Each excerpt references its exact source time. A tick-based
            // loop offset would replay the pickup under the later tempo.
            const starts=cut?[0,punch,bar(8)]:file==='extend'?[0,extension]:[0]
            for(const [i,position] of starts.entries()){
                const from=clock.ppqnToSeconds(position)
                const to=i+1<starts.length?clock.ppqnToSeconds(starts[i+1]):sample.duration
                if(!(to>from))throw Error('试听素材时长不足，请重新载入。')
                const region=AudioContentFactory.createNotStretchedRegion({
                    boxGraph:project.boxGraph,targetTrack:unit.trackBox,sample,audioFileBox,
                    name:title,position,waveformOffset:from
                })
                region.duration.setValue(i+1<starts.length?durationBeforeCut(to-from):to-from)
                region.loopDuration.setValue(sample.duration-from)
                const id=UUID.toString(region.address.uuid)
                originals[id]=title
                if(cut&&play&&i===1)selected=id
            }
        }
        MetaData.store(project.rootBox,originals,nightLabelsKey)
        const focus=selected?takeRegion(project,selected):undefined
        if(focus){project.regionSelection.select(focus);project.timelineFocus.focusRegion(focus)}
        setWorkArea(project)
    }
    try{project.editing.modify(importTracks,true)}
    catch(error){project.editing.revertPending();throw error}
    if(mixer&&mixTools){
        const {applyProducerChannels}=mixTools
        const valid=()=>!signal.aborted&&service.hasProfile&&service.project===project&&liteTracks(project).length===4
        applyProducerChannels(project,mixer.toChannelSteps(project,[{"track":3,"control":"gainDb","value":-2},{"track":1,"control":"pan","value":0.2},{"track":2,"control":"compress","value":0.18}]),{valid})
    }
    if(print){
        const [{insertProducerMix},audio]=print
        // The empty-project gate above becomes false after the import. At this
        // point insertProducerMix watches edits and guards the exact four lanes.
        const current=()=>!signal.aborted&&service.hasProfile&&service.project===project
        const trackIds=liteTracks(project).map(track=>track.id)
        if(!current()||trackIds.length!==playlist.length)throw Error(copy.changed)
        const atBar=(index:number)=>project.tempoMap.ppqnToSeconds(first+index*PPQN.Bar)
        await insertProducerMix(service,{start:atBar(8),end:atBar(12)},audio,{
            name:'GPT · 09–12 · B',signal,trackIds,valid:current
        })
        if(!current())throw Error(copy.changed)
    }
    service.profile.updateMetaData('name',projectTitle)
    service.timeline.range.showUnitInterval(0,first+(arrange?17:21)*PPQN.Bar)
    seekTimeline(project,producer?first+7*PPQN.Bar:arrange?0:first+(locked?6:3)*PPQN.Bar)
}
