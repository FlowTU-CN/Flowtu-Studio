import type {StudioService} from '../service/StudioService'
import {seekTimeline,timelinePosition} from './timeline-seek'
import {setTimelineSelection} from './timeline-selection'
import {monitorTake,type RecordingPreview} from './RecordingPreview'
import {liteTracks} from './lite-track-edit'
import {takeRegion} from './scoring-model'
import {AudioRegionBoxAdapter,TrackType} from '@opendaw/studio-adapters'
import {importMedia} from './media-import'
import {monoTake, requestedChannels} from './WorkbenchRecording'
import {trimMusic} from './generation-audio'
import {caption} from './workbench-copy'
import {recordPlan} from './record-plan'
import {punchCapture} from './record-pcm'

type Range={trackId?:string,start:number,end:number,valid?:()=>boolean,dialogue?:boolean}
type Plan=ReturnType<typeof recordPlan>

// The transport already supplies its own clicks when enabled. Supply only
// missing beats before time zero in that case. Never route the mic to speakers.
function countClicks(ctx:AudioContext,plan:Plan,at:number,metro:{enabled:boolean,gain:number,monophonic:boolean}){
    const notes:OscillatorNode[]=[]
    if(typeof ctx.createOscillator==='function')for(const click of plan.clicks){
        if(metro.enabled&&click.at>=plan.missing-.001)continue
        const start=at+click.at,osc=ctx.createOscillator(),level=ctx.createGain()
        osc.frequency.value=click.strong&&!metro.monophonic?1350:890
        level.gain.setValueAtTime(.36*Math.pow(10,metro.gain/20),start)
        level.gain.exponentialRampToValueAtTime(.00001,start+.055)
        osc.connect(level).connect(ctx.destination)
        osc.onended=()=>{osc.disconnect();level.disconnect()}
        osc.start(start);osc.stop(start+.06)
        notes.push(osc)
    }
    return ()=>notes.forEach(osc=>osc.disconnect())
}

/** One armed take. A pre-roll has a running transport but no recorded region. */
export function simpleRecorder(service:StudioService,tell:(s:string)=>void,state:(on:boolean,range?:Range)=>void,canEdit=()=>true){
    let epoch=0,pending=false,disposed=false
    let preview:RecordingPreview|undefined
    let stop:(()=>void)|undefined,count:(()=>number)|undefined
    const interrupt=()=>{epoch++;pending=false;stop?.()}
    async function toggle(range?:Range,bars:0|1|2=0){
        if(stop){stop();return}
        if(pending){interrupt();return}
        if(disposed||!canEdit()||!service.hasProfile)return
        // Starting a new take must not invalidate the previous take's pending
        // encoder callback. Only an interruption or project switch does that.
        const version=epoch,project=service.project,engine=service.engine,ctx=service.audioContext
        const live=()=>!disposed&&version===epoch&&canEdit()&&service.hasProfile&&service.project===project
        const pulse=range?Math.round(project.tempoMap.secondsToPPQN(range.start)):timelinePosition(project)
        const start=project.tempoMap.ppqnToSeconds(pulse)
        const length=range?range.end-start:Infinity
        const rows=liteTracks(project).filter(r=>r.track.type===TrackType.Audio)
        const dest=range?.trackId?rows.find(r=>r.id===range.trackId):
            rows.find(r=>project.captureDevices.get(r.unit.uuid).unwrapOrNull()?.armed.getValue())
        const usable=()=>!range?.trackId||!!dest&&dest.track.box.isAttached()&&!project.audioUnitFreeze.isFrozen(dest.unit)
        const valid=()=>usable()&&range?.valid?.()!==false
        if(!valid()||length<=0||!Number.isFinite(start))return tell('先在时间线上选择配音范围。')
        const channels=requestedChannels(project,dest?.unit,!!range)
        const plan=recordPlan(project,pulse,bars)
        const wait=plan.missing+start-plan.leadSeconds
        let stream:MediaStream|undefined,pcm:Awaited<ReturnType<typeof punchCapture>>
        let media:MediaRecorder|undefined,clicks:(()=>void)|undefined
        let armed=false,started=false,closed=false,restoreLoop=false
        let onIn:ReturnType<typeof setTimeout>,onOut:ReturnType<typeof setTimeout>,onPlay:ReturnType<typeof setTimeout>
        const loop=project.timelineBox.loopArea
        // Bypass looping for this pass without changing locators or creating
        // undo steps. Do not re-enable a different project's transport.
        function loopEnabled(enabled:boolean){
            project.boxGraph.beginTransaction()
            try{loop.enabled.setValue(enabled);project.boxGraph.endTransaction()}
            catch(error){if(project.boxGraph.inTransaction())project.boxGraph.abortTransaction();throw error}
        }
        function release(){
            clearTimeout(onPlay);clearTimeout(onIn);clearTimeout(onOut)
            clicks?.()
            if(armed&&service.hasProfile&&service.project===project)engine.stop()
            if(restoreLoop&&project.timelineBox.isAttached())loopEnabled(true)
            restoreLoop=false
            stream?.getTracks().forEach(t=>t.stop())
        }
        try{
            pending=true
            if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('当前浏览器不支持录音。')
            if(ctx.state==='suspended')await ctx.resume()
            if(!live())return
            stream=await navigator.mediaDevices.getUserMedia({audio:channels?{channelCount:{ideal:channels}}:true})
            const input=stream.getAudioTracks()[0]
            const actual=input?.getSettings().channelCount
            const monoDevice=channels===2&&actual===1
            if(live()&&valid()&&range)pcm=await punchCapture(ctx,stream,channels===1||actual===1?1:2).catch(()=>undefined)
            if(!live()||!valid()){
                pcm?.release();release()
                if(live())tell('先在时间线上选择配音范围。')
                return
            }
            const pieces:Blob[]=[]
            const title=caption(range?.dialogue?'配音':'录音')+' '+new Date().toTimeString().slice(0,8).replaceAll(':','-')
            let cursor=start
            async function save(file?:File){
                if(!live())return
                if(!file?.size){tell('未录入声音，请检查麦克风。');return}
                try{
                    let take=!pcm&&(channels===1||monoDevice)?await monoTake(ctx,file):file
                    if(range&&!pcm){
                        const audio=await ctx.decodeAudioData(await take.arrayBuffer())
                        if(audio.duration>length)take=new File([trimMusic(audio,length)],title+'.wav',{type:'audio/wav'})
                    }
                    if(!live()||!usable())return
                    const id=await importMedia(service,take,dest?{kind:'existing',trackId:dest.id,atPointer:true}:{kind:'new'},pulse)
                    const region=takeRegion(project,id)
                    if(region instanceof AudioRegionBoxAdapter){
                        region.box.file.targetAddress.ifSome(file=>project.keepSampleInStorage(file.uuid))
                        // Import selects the new clip and clears the time selection.
                        // Keep the punch locators for the next pass, even on an early stop.
                        if(range&&live()&&!stop&&!pending&&project.regionSelection.selected().includes(region)){
                            region.trackBoxAdapter.ifSome(track=>setTimelineSelection(project,{
                                start:pulse,end:Math.round(project.tempoMap.secondsToPPQN(range.end))
                            },track))
                        }
                    }
                    const added=dest?'录音已加入 '+dest.label:'录音已添加到新轨道'
                    tell(monoDevice?added+'。当前输入仅提供单声道。':added)
                }catch{if(live())tell('录音解码失败，请使用 Chrome 重试。')}
            }
            if(!pcm){
                media=new MediaRecorder(stream)
                const encoder=media
                media.ondataavailable=e=>{if(e.data.size)pieces.push(e.data)}
                media.onstop=()=>{
                    const ext=encoder.mimeType.includes('mp4')?'m4a':encoder.mimeType.includes('ogg')?'ogg':'webm'
                    return save(new File(pieces,title+'.'+ext,{type:encoder.mimeType}))
                }
            }
            const finish=(atOut=false)=>{
                if(closed)return
                closed=true
                // The worklet may have captured the entire range while this
                // tab's timers were suspended before the preview could start.
                if(pcm&&atOut&&live()&&valid())started=true
                const end=preview?.stop()
                if(started)cursor=range?Math.min(atOut?range.end:end??start,range.end):end??start
                if(pcm){
                    if(started&&live())void pcm.stop(title).then(save).catch(()=>{if(live())tell('未录入声音，请检查麦克风。')})
                    else pcm.release()
                }else if(media?.state==='recording')media.stop()
                release()
                preview=undefined;count=undefined;stop=undefined;pending=false
                if(live()){
                    seekTimeline(project,Math.round(project.tempoMap.secondsToPPQN(cursor)))
                    if(!started)tell('已取消录音预备。')
                }
                if(!disposed)state(false)
            }
            stop=()=>finish()
            input?.addEventListener?.('ended',stop,{once:true})
            if(engine.isPlaying.getValue())engine.stop()
            if(loop.enabled.getValue()){loopEnabled(false);restoreLoop=true}
            seekTimeline(project,plan.leadPulse)
            armed=true
            const clock=ctx.currentTime
            const play=()=>{
                if(closed)return
                if(!live()||!valid()){finish();return}
                engine.play()
            }
            const begin=()=>{
                if(closed)return
                if(!live()||!valid()){finish();return}
                count=undefined
                started=true
                try{
                    media?.start()
                    preview=monitorTake(ctx,stream!,start,dest?.id,pcm?clock+wait:undefined)
                    if(range&&!pcm)onOut=setTimeout(()=>finish(true),Math.max(1,Math.round(length*1000)))
                    state(true,range)
                    tell('正在录音，再点一次结束并加入工程。')
                }catch{finish();tell('无法使用麦克风，请检查浏览器权限。')}
            }
            if(pcm)void pcm.start(clock+wait,length).then(()=>finish(true))
            if(plan.missing>.001)onPlay=setTimeout(play,plan.missing*1000)
            else play()
            if(wait>.001){
                clicks=countClicks(ctx,plan,clock,engine.preferences.settings.metronome)
                count=()=>Math.max(1,plan.clicks.filter(c=>c.at>ctx.currentTime-clock+.005).length+1)
                onIn=setTimeout(begin,wait*1000)
                state(true,range)
                tell('录音预备')
            }else begin()
        }catch(error){
            pcm?.release()
            preview?.stop();preview=undefined
            release()
            if(version!==epoch||disposed)return
            count=undefined;stop=undefined;pending=false
            state(false)
            tell(error instanceof DOMException?'无法使用麦克风，请检查浏览器权限。':String(error))
        }finally{if(version===epoch)pending=false}
    }
    return {toggle,interrupt,get active(){return !!stop||pending},get preview(){return preview},get remaining(){return count?.()},
        dispose(){disposed=true;interrupt()}}
}
