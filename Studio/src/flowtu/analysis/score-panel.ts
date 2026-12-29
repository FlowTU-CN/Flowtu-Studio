import {prepareScore} from './analysis-jobs'
import {portalSession} from '../studio-transport.mjs'

type ScorePanel={
    name:string,scope:string,area:{start:number,end:number},
    panel:HTMLElement,choices:HTMLElement,stage:HTMLElement,
    trace:{step:(title:string,detail?:string)=>void,finish:()=>void},
    signal:AbortSignal,choice:(label:string,fn:()=>void|Promise<void>)=>HTMLButtonElement,
    close:()=>void,render:()=>Promise<ArrayBuffer>
}

function clock(seconds:number){
    const ms=Math.round(seconds*1000)
    return String(Math.floor(ms/60000)).padStart(2,'0')+':'+((ms%60000)/1000).toFixed(3).padStart(6,'0')
}

export async function showScorePanel({name,scope,area,panel,choices,stage,trace,signal,choice,close,render}:ScorePanel){
    const session=portalSession()
    const title=document.createElement('h3'),info=document.createElement('p')
    title.textContent=name+' · '+scope
    title.style.overflowWrap='anywhere'
    const duration=area.end-area.start
    info.textContent=clock(area.start)+' – '+clock(area.end)+'  ·  '+duration.toFixed(2)+' 秒'
    panel.append(title,info)
    const primary=(label:string,fn:()=>void|Promise<void>)=>{
        choice(label,fn).classList.add('ft-tempo-primary')
    }
    function failure(error:unknown,label:string,retry:()=>Promise<void>){
        if(signal.aborted)return
        trace.finish()
        stage.textContent=error instanceof Error?error.message:'五线谱服务暂不可用。'
        choices.replaceChildren()
        primary(label,retry)
        choice('关闭',close)
    }
    async function prepare(){
        choices.replaceChildren()
        trace.step('正在检查五线谱服务')
        try{
            if(session!==portalSession())throw Error('登录已变化，请重新打开五线谱。')
            const generate=await prepareScore(duration,signal)
            signal.throwIfAborted()
            trace.finish()
            stage.textContent='仅上传上述范围的音频用于制谱，生成 PDF，不修改工程。'
            primary('生成功能谱',async()=>{
                choices.replaceChildren()
                choice('取消生成',close)
                let download:Awaited<ReturnType<typeof generate>>
                try{
                    download=await generate(await render(),trace)
                }catch(e){
                    failure(e,'重新检查',prepare)
                    return
                }
                const load=async()=>{
                    choices.replaceChildren()
                    choice('关闭',close)
                    trace.step('五线谱已生成，正在读取 PDF')
                    try{
                        const pdf=await download()
                        signal.throwIfAborted()
                        const url=URL.createObjectURL(pdf)
                        signal.addEventListener('abort',()=>URL.revokeObjectURL(url),{once:true})
                        const open=(save:boolean)=>{
                            if(session!==portalSession()){close();return}
                            const a=document.createElement('a')
                            a.href=url
                            if(save)a.download=(name.replace(/[\\/:*?"<>|]/g,'_').slice(0,90)||'音轨')+'-五线谱.pdf'
                            else{a.target='_blank';a.rel='noopener noreferrer'}
                            a.click()
                        }
                        trace.finish()
                        stage.textContent='五线谱已生成 · PDF · '+Math.ceil(pdf.size/1024)+' KB'
                        choices.replaceChildren()
                        // The shared choice helper locks one-shot actions after a click.
                        // Opening the same local file must not require another generation.
                        const fileAction=(label:string,save:boolean)=>{
                            const button=choice(label,()=>{
                                try{open(save)}finally{button.disabled=false}
                            })
                            return button
                        }
                        fileAction('下载 PDF',true).classList.add('ft-tempo-primary')
                        fileAction('预览',false)
                        choice('关闭',close)
                    }catch(e){failure(e,'重新下载',load)}
                }
                await load()
            })
            choice('取消',close)
        }catch(e){failure(e,'重新检查',prepare)}
    }
    await prepare()
}
