import type {HarmonyScope} from '../TimelineHarmony'

type ScopeInfo={scope:HarmonyScope,start:number,end:number,audio:number,midi:number,clips:number,tracks:string[]}
export type HarmonyReport={
    scopes:ScopeInfo[],elapsed:string,message:string,detected:string,warning:string
}

function clock(seconds:number){
    const cs=Math.round(seconds*100)
    const minutes=Math.floor(cs/6000).toString().padStart(2,'0')
    const rest=(cs%6000/100).toFixed(2).padStart(5,'0')
    return minutes+':'+rest
}

function scopeCard({scope,start,end,audio,midi,clips,tracks}:ScopeInfo){
    const card=document.createElement('div')
    card.className='ft-harmony-scope'
    const range=document.createElement('strong')
    range.textContent=scope+' · '+clock(start)+' – '+clock(end)+' · 时长 '+clock(end-start)
    const count=document.createElement('div')
    count.textContent='范围内有 '+audio+' 条音频轨和 '+midi+' 条 MIDI 轨，共 '+clips+' 个片段。'
    const names=document.createElement('div')
    names.setAttribute('data-no-i18n','')
    names.className='ft-harmony-tracks'
    names.textContent=tracks.join(' / ')
    card.append(range,count,names)
    return card
}

// Pause during user decisions. A percentage refers to the current set of
// model windows only, never an estimated fraction of the entire operation.
export function harmonyDisplay(stage:HTMLElement){
    const scope=document.createElement('div'),notice=document.createElement('div')
    const progress=document.createElement('progress'),elapsed=document.createElement('div')
    notice.className='ft-harmony-notice'
    elapsed.className='ft-harmony-elapsed'
    progress.setAttribute('aria-label','模型窗口进度')
    progress.hidden=true
    stage.before(scope,notice)
    stage.after(progress,elapsed)
    let accumulated=0,started=0,timer:ReturnType<typeof setInterval>|undefined
    const scopes:ScopeInfo[]=[]
    const update=()=>{
        const seconds=(accumulated+(timer===undefined?0:performance.now()-started))/1000
        elapsed.textContent='分析用时 '+Math.floor(seconds/60)+':'+String(Math.floor(seconds)%60).padStart(2,'0')
    }
    const pause=()=>{
        progress.hidden=true
        if(timer===undefined)return
        accumulated+=performance.now()-started
        clearInterval(timer)
        timer=undefined
        update()
    }
    return {
        show(info:ScopeInfo){
            scopes.push(info)
            scope.replaceChildren(scopeCard(info))
        },
        note(text:string){notice.textContent=text},
        step(windows?:{completed:number,total:number}){
            if(timer===undefined){
                started=performance.now()
                timer=setInterval(update,1000)
                update()
            }
            progress.hidden=!windows
            if(windows){
                progress.max=windows.total
                progress.value=windows.completed
            }
        },
        pause,
        summary(){
            pause()
            return {scopes,elapsed:elapsed.textContent??''}
        }
    }
}

export function showHarmonyReport(report:HarmonyReport,onClose:()=>void){
    const dialog=document.createElement('dialog')
    dialog.className='ft-tempo-dialog ft-harmony-dialog'
    dialog.setAttribute('aria-label','上次和声分析')
    dialog.innerHTML='<header><h2>上次和声分析</h2><button type="button" aria-label="关闭" title="关闭">×</button></header>'
    const message=document.createElement('p')
    message.className='ft-analysis-content'
    message.textContent=[report.message,report.warning,report.elapsed].filter(Boolean).join('\n')
    dialog.append(...report.scopes.map(scopeCard),message)
    if(report.detected){
        const label=document.createElement('h3'),names=document.createElement('div')
        label.textContent='识别出的和弦'
        names.className='ft-analysis-content'
        names.setAttribute('data-no-i18n','')
        names.textContent=report.detected
        dialog.append(label,names)
    }
    const close=()=>{
        dialog.onclose=null
        dialog.close()
        dialog.remove()
        onClose()
    }
    dialog.querySelector('button')!.onclick=close
    dialog.onclose=close
    document.body.append(dialog)
    dialog.showModal()
    return close
}
