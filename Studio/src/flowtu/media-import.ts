import {liteTracks} from './lite-track-edit'
import {readSongTags,songInfo,storeSongInfo,type SongInfo} from './SongInfo'
import {markSystemTrack} from './NightFerryLabels'
import {lyriaLinkKey,type LyriaLink} from './lyria-project'
import {audioOriginKey,type AudioOrigin} from './music-separation'
import {keyName,songKeyId,seedSongTempo,pickupInfo} from './StudioConductor'
import {readChordTrack} from './StudioChordTrack'
import {assignStudioTint} from './StudioPalette'
import {setMidiTrackName} from "./track-name"
import {UUID, Progress} from '@opendaw/lib-std'
import {PPQN,TimeBase} from '@opendaw/lib-dsp'
import {MidiFile,ControlType} from '@opendaw/lib-midi'
import {createSampledInstrument,instrumentPreset,guessInstrument,insertVoices,type Voice} from './StudioInstruments'
import {AudioFileBox} from '@opendaw/studio-boxes'
import {AudioRegionBoxAdapter, InstrumentFactories, MetaData, NoteRegionBoxAdapter, TrackBoxAdapter, TrackType, type Sample} from '@opendaw/studio-adapters'
import {AudioContentFactory, type Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {assetLaneOrigin, displayTrack, isAssetLane, playbackLanes} from './playback-lanes'
import {reserveAssetLane} from './scoring-assets'
import {cutWithCrossfade,settleAudioOverlap} from './crossfades'

type Kind = 'audio' | 'midi'
export type RedrawPunch={end:number,valid:()=>boolean,parts?:readonly string[]}
export type FirstTempo={bpm:number,n:number,d:number,onset:number,sourceId?:string}
type SourceWindow={offset:number,length:number} // seconds within the stored, uncut sample
export type MediaDestination = ({kind: 'new' | 'assets',sourceWindow?:SourceWindow,preserveSelection?:()=>boolean,valid?:()=>boolean,companion?:()=>void,below?:string,songKey?:string,punch?:RedrawPunch,firstTempo?:FirstTempo,audioOrigin?:AudioOrigin,lyriaLink?:LyriaLink,systemTitle?:string,muted?:boolean,trimDb?:number} | {kind: 'existing'; trackId: string; atPointer?: boolean}) & {songInfo?:SongInfo}

// An untouched clock may follow the very first raw recording. Never re-time
// other material, a warped loop, or an authored (even disabled) tempo map.
export function canSeedReference(p:Project,sourceId?:string){
    const timeline=p.timelineBoxAdapter
    if(timeline.signatureTrack.size||pickupInfo(p).first||readChordTrack(p).length||
        timeline.tempoTrackEvents.nonEmpty()&&!timeline.tempoTrackEvents.unwrap().events.isEmpty())return false
    const rows=liteTracks(p)
    if(!sourceId)return !p.editing.canUndo()&&!rows.length
    if(p.tempoMap.getTempoAt(0)!==120||timeline.signatureTrack.signatureAt(0).join('/')!=='4/4')return false
    const clips=rows.flatMap(r=>r.clips)
    const first=clips[0]
    return clips.length===1&&first.id===sourceId&&first.start===0&&first.region instanceof AudioRegionBoxAdapter&&
        first.region.timeBase===TimeBase.Seconds&&first.region.isPlayModeNoStretch
}
type Note = {position: number; duration: number; pitch: number; velocity: number}
const sdkType = (kind: Kind) => kind === 'audio' ? TrackType.Audio : TrackType.Notes
export const assetOnlyUnitOrigin = 'flowtu:asset-only-unit'

export function mediaKind(file: Pick<File, 'name' | 'type'>): Kind | undefined {
    if (/\.(mid|midi|smf|kar)$/i.test(file.name) || /midi/i.test(file.type)) return 'midi'
    if (/^audio\//i.test(file.type) || /\.(wav|wave|mp3|aac|m4a|flac|ogg|oga|opus|aif|aiff|caf|weba)$/i.test(file.name)) return 'audio'
    return undefined
}

function tracksOfKind(project: Project, kind: Kind) {
    return project.rootBoxAdapter.audioUnits.adapters().filter(unit => !unit.isOutput && !project.audioUnitFreeze.isFrozen(unit))
        .sort((a, b) => a.indexField.getValue() - b.indexField.getValue())
        .flatMap(unit => unit.tracks.values().filter(t => t.type === sdkType(kind))
            .sort((a, b) => a.indexField.getValue() - b.indexField.getValue()).map(track => ({unit, track})))
}

export function importTargets(project: Project, kind: Kind) {
    return tracksOfKind(project, kind).filter(({track}) => !isAssetLane(track) && displayTrack(track) === track)
        .map(({unit, track}) => ({id: UUID.toString(track.uuid), name: unit.label + (track.listIndex > 0 ? ' · ' + (track.listIndex + 1) : '')}))
}

export function readMidi(data: ArrayBuffer,title='') {
    const format = MidiFile.decoder(data).decode()
    if (format.timeDivision <= 0 || format.timeDivision & 0x8000) throw new Error('MIDI import requires beat-based timing. SMPTE time division is unsupported.')
    if (format.formatType !== 0 && format.formatType !== 1) throw new Error('Choose a type 0 or type 1 Standard MIDI File.')
    const at = (ticks: number) => Math.round(ticks * PPQN.Quarter / format.timeDivision)
    const notes: Note[] = []
    let duration = 0
    const voices:Voice[]=[]
    let identified=!!guessInstrument(title)
    for (const track of format.tracks) {
        for (const event of track.metaEvents) duration = Math.max(duration, at(event.ticks))
        for (const [channel, events] of track.controlEvents) {
            const instruments=new Map<number,Voice>()
            const open = new Map<number, {position: number; velocity: number;voice:Voice}[]>()
            const hint=guessInstrument(title)
            if(channel===9)identified=true
            let program=hint?.program??0
            const isDrum=channel===9||!!hint?.isDrum&&format.tracks.length===1
            for (const event of events) {
                const position = at(event.ticks)
                duration = Math.max(duration, position)
                if(event.type===ControlType.PROGRAM_CHANGE){identified=true;program=event.param0&127}
                event.accept({
                    noteOn(pitch, velocity) {
                        const queue = open.get(pitch) ?? []
                        let voice=instruments.get(program)
                        if(!voice){
                            const name=instrumentPreset({program,isDrum}).name
                            voice={program,isDrum,name,notes:[]}
                            voices.push(voice)
                            instruments.set(program,voice)
                        }
                        queue.push({position, velocity,voice})
                        open.set(pitch, queue)
                    },
                    noteOff(pitch) {
                        const onset = open.get(pitch)?.shift()
                        if (!onset) return
                        const length = Math.max(1, position - onset.position)
                        const {voice,...info}=onset
                        const note={...info,pitch,duration:length}
                        notes.push(note)
                        voice.notes.push(note)
                        duration = Math.max(duration, onset.position + length)
                    }
                })
            }
        }
    }
    if (!notes.length) throw new Error('This MIDI file contains no playable notes.')
    const parts=voices.filter(v=>v.notes.length)
    if(parts.length===1&&title)parts[0].name=title
    return {kind: 'midi' as const, duration, notes, voices:parts,identified}
}

// The sample ID is derived from the source bytes. Dragging in the same
// file again must not erase a saved Studio prompt or subsequent analysis.
function attachSongInfo(project:Project,regionId:string,details:SongInfo){
    const previous=songInfo(project,regionId)
    if(previous&&details.origin==='tags')return
    storeSongInfo(project,regionId,previous?{
        analysisLyrics:previous.analysisLyrics,analysisStyle:previous.analysisStyle,...details
    }:details)
}

async function readAudio(service: StudioService, title: string, data: ArrayBuffer, file:File, info?:SongInfo) {
    const [sample,details] = await Promise.all([
        service.sampleService.importFile({name: title, bpm: 0, arrayBuffer: data, progressHandler: Progress.Empty}),
        info ?? readSongTags(file)
    ])
    if (!Number.isFinite(sample.duration) || sample.duration <= 0) throw new Error('This audio file has no playable duration.')
    await service.sampleManager.getAudioData(UUID.parse(sample.uuid))
    return {kind: 'audio' as const, sample, songInfo:details}
}

// 主站以 Blob 传入已下载的音频。先逐个解码，整批成功后再创建音轨。
export async function prepareFlowDeckAudio(service: StudioService, title: string, audio: Blob) {
    const file = new File([audio], title, {type: audio.type})
    return (await readAudio(service, title, await audio.arrayBuffer(), file)).sample
}

export function placeFlowDeckAudio(project: Project, title: string, sample: Sample, at: number, start: number, end: number) {
    const position = Math.round(project.tempoMap.secondsToPPQN(at))
    const complete = Math.ceil(project.tempoMap.secondsToPPQN(at + end - start))
    if (!Number.isSafeInteger(complete) || complete > 0x7fffffff || complete <= position)
        throw new Error('音轨超出时间线范围。')
    const {trackBox,audioUnitBox} = project.api.createInstrument(InstrumentFactories.Tape, {name: title})
    assignStudioTint(project,audioUnitBox)
    return placeAudio(project, project.boxAdapters.adapterFor(trackBox, TrackBoxAdapter), title, sample, position,
        undefined, undefined, {offset:start, length:end-start})
}

export async function importMedia(service: StudioService, file: File, destination: MediaDestination, requestedPosition?: number): Promise<string> {
    if (!service.hasProfile) throw new Error('Open a project before importing media.')
    const project = service.project, kind = mediaKind(file)
    if (!kind) throw new Error('Choose an audio file or a Standard MIDI File.')
    const title = file.name.replace(/\.[^.]+$/, '') || file.name
    const data = await file.arrayBuffer()
    const media = kind === 'midi' ? readMidi(data,title) : await readAudio(service, title, data, file, destination.songInfo)
    if (!service.hasProfile || service.project !== project) throw new Error('The project changed. Import the file again.')
    const requested=destination.kind==='new'?destination.sourceWindow:undefined
    let sourceWindow:SourceWindow|undefined
    if(requested){
        const {offset,length}=requested
        if(media.kind!=='audio'||!Number.isFinite(offset)||!Number.isFinite(length)||offset<0||length<=0||
            offset>=media.sample.duration||offset+length>media.sample.duration+.01)
            throw Error('生成结果未覆盖请求区间。')
        sourceWindow={offset,length:Math.min(length,media.sample.duration-offset)}
    }
    const tracks = tracksOfKind(project, kind)
    let track = destination.kind === 'existing' ? tracks.find(({track}) =>
        UUID.toString(track.uuid) === destination.trackId && !isAssetLane(track) && displayTrack(track) === track)?.track : undefined
    if (destination.kind === 'existing' && !track) throw new Error('The destination track is no longer available.')
    let position = destination.kind === 'assets' ? 0 : Math.max(0, Math.round(requestedPosition ?? service.engine.position.getValue()))
    const endAt = (start: number) => media.kind === 'midi' ? start + media.duration :
        Math.ceil(project.tempoMap.secondsToPPQN(project.tempoMap.ppqnToSeconds(start) + (sourceWindow?.length??media.sample.duration)))
    const exact=destination.kind==='existing' && destination.atPointer===true && requestedPosition!==undefined
    if (track && !exact) {
        const occupied = playbackLanes(track).flatMap(lane => lane.regions.collection.asArray()).sort((a, b) => a.position - b.position)
        for (const region of occupied) {
            if (requestedPosition !== undefined && endAt(position) <= region.position) break
            position = Math.max(position, Math.ceil(region.complete))
        }
    }
    const source=destination.kind==='new'&&destination.below?liteTracks(project).find(r=>r.id===destination.below):undefined
    if(destination.kind==='new'&&destination.valid&&(!destination.valid()||destination.below&&!source))
        throw Error('选区或音轨已变化，请从生成记录重新试听。')
    const anchor=source?.unit.box
    const punch=destination.kind==='new'&&media.kind==='audio'?destination.punch:undefined
    // Validate again after asynchronous decoding. Never touch a stale selection,
    // or mute a larger region than the newly imported, trimmed performance.
    if(punch&&(!punch.valid()||!source||project.audioUnitFreeze.isFrozen(source.unit)||
        !Number.isSafeInteger(punch.end)||punch.end<=position||punch.end>endAt(position)+1))
        throw Error('选区或音轨已变化，请从生成记录重新试听。')
    const replaced=punch&&source?source.clips.map(c=>c.region).filter(r=>
        !r.mute&&r.position<punch.end&&Math.round(r.complete)>position):[]
    if(punch?.parts&&replaced.some(r=>!punch.parts!.includes(UUID.toString(r.uuid))))
        throw Error('选区有其他片段重叠，已保留生成记录，原轨未更改。')
    if(punch&&!replaced.length)throw Error('未找到原片段，请从生成记录重新试听。')
    // New-track imports preserve independent performance parts. An explicit drag onto a
    // MIDI instrument still plays through that instrument, and asset lanes stay single clips.
    // If there is no instrument metadata, preserve the original single-track import.
    if(destination.kind==='new'&&media.kind==='midi'&&media.identified)
        return insertVoices(service,project,media.voices,position,media.duration,anchor)
    const seed=destination.kind==='new'&&position===0&&media.kind==='audio'&&destination.firstTempo&&
        canSeedReference(project,destination.firstTempo.sourceId)?destination.firstTempo:undefined
    const end = endAt(position)
    if (!Number.isSafeInteger(end) || end > 0x7fffffff) throw new Error('The import exceeds the timeline duration limit.')
    return project.editing.modify(() => {
        // A prepared MIDI guide and the decoded performance share one undo step.
        if(destination.kind==='new')destination.companion?.()
        if(seed)seedSongTempo(project,seed.bpm,seed.onset,seed.n,seed.d)
        if (destination.kind === 'assets' && tracks.length) {
            track = reserveAssetLane(project, tracks[0].track, position, end)
        } else if (!track) {
            const settings = {name: destination.kind === 'assets' ? 'Asset library' : title}
            const product = kind === 'audio' ? project.api.createInstrument(InstrumentFactories.Tape, settings) :
                createSampledInstrument(project,undefined,settings.name)
            if(destination.kind==='new'&&destination.systemTitle)
                markSystemTrack(project,UUID.toString(product.trackBox.address.uuid),destination.systemTitle,product.instrumentBox.label.getValue(),title)
            if (destination.kind === 'new') assignStudioTint(project,product.audioUnitBox)
            if (destination.kind==='new'&&destination.muted) product.audioUnitBox.mute.setValue(true)
            if (destination.kind==='new'&&destination.trimDb!==undefined&&destination.trimDb<product.audioUnitBox.volume.getValue())
                product.audioUnitBox.volume.setValue(destination.trimDb)
            if(anchor)project.api.placeAudioUnit(product.audioUnitBox,anchor.index.getValue()+1)
            if(punch&&anchor){
                product.audioUnitBox.volume.setValue(anchor.volume.getValue())
                // Keep the original performance and the new take in one undoable edit.
                for(const clip of replaced){
                    if(Math.round(clip.complete)>punch.end)
                        cutWithCrossfade(project,clip,punch.end,true).unwrap('无法切分选区终点。')
                    const inside=clip.position<position?cutWithCrossfade(project,clip,position,true).unwrap('无法切分选区起点。'):clip
                    inside.box.mute.setValue(true)
                }
            }
            if (kind === 'midi' && destination.kind === 'new') setMidiTrackName(product.audioUnitBox, title)
            track = project.boxAdapters.adapterFor(product.trackBox, TrackBoxAdapter)
            if (destination.kind === 'assets') {
                track.enabled.setValue(false)
                MetaData.store(product.trackBox, true, assetLaneOrigin)
                MetaData.store(product.audioUnitBox, true, assetOnlyUnitOrigin)
            }
        }
        if (exact && media.kind==='midi' && track.regions.collection.asArray().some(r => r.position<end && r.complete>position)) {
            track=project.boxAdapters.adapterFor(project.api.createNoteTrack(track.audioUnit),TrackBoxAdapter)
        }
        const region = media.kind === 'audio' ? placeAudio(project, track, title, media.sample, position,destination.kind==='existing'?undefined:destination.audioOrigin,
            destination.kind==='existing'?undefined:destination.lyriaLink,sourceWindow) :
            project.boxAdapters.adapterFor(project.api.createNoteRegion({trackBox: track.box, position, duration: media.duration, name: title}), NoteRegionBoxAdapter)
        if(media.kind==='audio'&&media.songInfo)attachSongInfo(project,UUID.toString(region.uuid),media.songInfo)
        if(destination.kind!=='existing'&&destination.systemTitle)
            markSystemTrack(project,UUID.toString(region.uuid),destination.systemTitle,title,title)
        // Adopt the first detected song key in the same undo step as the clip. Recheck
        // after decoding to preserve edits made while the audio was being imported.
        if(destination.kind==='new'&&media.kind==='audio'&&keyName(destination.songKey)&&!keyName(MetaData.read(project.rootBox,songKeyId)))
            MetaData.store(project.rootBox,keyName(destination.songKey),songKeyId)
        if(exact && region instanceof AudioRegionBoxAdapter) settleAudioOverlap(project,region,track)
        if (media.kind === 'midi' && region instanceof NoteRegionBoxAdapter) {
            for (const note of media.notes) project.api.createNoteEvent({owner: region.box, ...note})
        }
        if (destination.kind !== 'assets') {
            if(destination.kind!=='new'||!destination.preserveSelection?.()){
                project.regionSelection.deselectAll()
                project.regionSelection.select(region)
                project.timelineFocus.focusRegion(region)
            }
            const length = project.timelineBox.durationInPulses
            const extent=seed?Math.ceil(Math.max(region.complete,...liteTracks(project).flatMap(row=>row.clips.map(c=>c.region.complete)))):end
            if (extent > length.getValue()) length.setValue(extent)
        }
        return UUID.toString(region.uuid)
    }, true).unwrap()
}

export function placeAudio(project: Project, track: TrackBoxAdapter, title: string, sample: Sample, position: number,origin?:AudioOrigin,link?:LyriaLink,sourceWindow?:SourceWindow) {
    const id = UUID.parse(sample.uuid)
    const audioFileBox = project.boxGraph.findBox<AudioFileBox>(id).unwrapOrElse(() =>
        AudioFileBox.create(project.boxGraph, id, box => {box.fileName.setValue(title); box.endInSeconds.setValue(sample.duration)}))
    project.trackUserCreatedSample(id)
    if(link)MetaData.store(audioFileBox,link,lyriaLinkKey)
    if(origin)MetaData.store(audioFileBox,origin,audioOriginKey)
    const region = AudioContentFactory.createNotStretchedRegion({boxGraph: project.boxGraph, targetTrack: track.box, sample, audioFileBox, name: title, position,
        waveformOffset:sourceWindow?.offset})
    if(sourceWindow){
        // The trim handle can reveal the remainder of the recording, never a repetition.
        region.duration.setValue(sourceWindow.length)
        region.loopDuration.setValue(sample.duration-sourceWindow.offset)
    }
    const adapter=project.boxAdapters.adapterFor(region, AudioRegionBoxAdapter)
    if(sourceWindow){
        // Keep the short anti-click fades on the moving edges, not baked into the sample.
        const map=project.tempoMap,start=map.ppqnToSeconds(position),end=start+sourceWindow.length
        const fade=Math.min(.005,sourceWindow.length/2)
        if(sourceWindow.offset>0)adapter.fading.inField.setValue(map.secondsToPPQN(start+fade)-position)
        if(sourceWindow.offset+sourceWindow.length<sample.duration)
            adapter.fading.outField.setValue(map.secondsToPPQN(end)-map.secondsToPPQN(end-fade))
    }
    return adapter
}

/** Prepare all new media before modifying the graph. A split is one reversible edit.
 * For a repaired song the pair is [audible correction, muted signed original]. */
export async function importStemGroup(service:StudioService,files:File[],startSeconds:number,below?:string,origins:(AudioOrigin|undefined)[]=[],valid?:()=>boolean,titles:(string|undefined)[]=[],links:(LyriaLink|undefined)[]=[],hum?:{companion:()=>void,songKey?:string},infos:readonly (SongInfo|undefined)[]=[],windows:readonly (SourceWindow|undefined)[]=[],preserveSelection=false){
    if(!service.hasProfile||!files.length)throw Error('请先打开工程。')
    const p=service.project
    const unchanged=()=>service.hasProfile&&service.project===p
    const layers:{name:string,sample:Sample,songInfo?:SongInfo}[]=[]
    for(const file of files){
        const name=file.name.replace(/\.[^.]+$/,'')
        const {sample,songInfo}=await readAudio(service,name,await file.arrayBuffer(),file,infos[layers.length])
        if(!unchanged())throw Error('工程已切换，取消导入。')
        layers.push({name,sample,songInfo})
    }
    if(hum&&(layers.length!==2||links[0]||layers[0].sample.uuid===layers[1].sample.uuid))
        throw Error('音频格式无效。')
    const position=Math.max(0,Math.round(p.tempoMap.secondsToPPQN(startSeconds)))
    const end=Math.ceil(p.tempoMap.secondsToPPQN(startSeconds+Math.max(...layers.map((s,i)=>windows[i]?.length??s.sample.duration))))
    if(!Number.isSafeInteger(end)||end>0x7fffffff)throw Error('分轨音频超过时间线长度上限。')
    const anchor=below?liteTracks(p).find(r=>r.id===below)?.unit.box:undefined
    if(valid&&(!valid()||below&&!anchor))throw Error('选区或音轨已变化，请从生成记录重新试听。')
    const ids:string[]=[]
    p.editing.modify(()=>{
        hum?.companion()
        if(hum&&keyName(hum.songKey)&&!keyName(MetaData.read(p.rootBox,songKeyId)))
            MetaData.store(p.rootBox,keyName(hum.songKey),songKeyId)
        let offset=1
        let first:AudioRegionBoxAdapter|undefined
        for(const {name,sample,songInfo} of layers){
            const product=p.api.createInstrument(InstrumentFactories.Tape,{name})
            assignStudioTint(p,product.audioUnitBox)
            if(anchor)p.api.placeAudioUnit(product.audioUnitBox,anchor.index.getValue()+offset++)
            if(!hum)product.audioUnitBox.volume.setValue(-6)
            else if(ids.length===1)product.audioUnitBox.mute.setValue(true)
            const track=p.boxAdapters.adapterFor(product.trackBox,TrackBoxAdapter)
            const region=placeAudio(p,track,name,sample,position,origins[ids.length],links[ids.length],windows[ids.length])
            if(songInfo)attachSongInfo(p,UUID.toString(region.uuid),songInfo)
            const key=titles[ids.length]
            if(key){
                markSystemTrack(p,UUID.toString(product.trackBox.address.uuid),key,product.instrumentBox.label.getValue(),name)
                markSystemTrack(p,UUID.toString(region.uuid),key,name,name)
            }
            p.keepSampleInStorage(UUID.parse(sample.uuid))
            ids.push(UUID.toString(region.uuid))
            first??=region
        }
        if(first&&!preserveSelection){p.regionSelection.deselectAll();p.regionSelection.select(first);p.timelineFocus.focusRegion(first)}
        const length=p.timelineBox.durationInPulses
        if(length.getValue()<end)length.setValue(end)
    },true)
    return ids
}
