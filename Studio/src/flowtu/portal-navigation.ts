export function portalTarget(origin:string,development:boolean,configured?:string){
    if(!development)return new URL('/',origin).href
    // The local dev server owns "/" itself. Never send a project URL, an
    // invitation or a credential to a destination supplied by the address bar.
    try{
        const url=new URL(configured?.trim()??'')
        if(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&url.origin!==origin)
            return url.href
    }catch{/* Missing or invalid local configuration. */}
    return undefined
}

export type PortalChoice='cancel'|'continue'|'retry'|'discard'
export type PortalPrompt='tasks'|'owner'|'member'|'failed'
type Room={session:object,role:string,leave:()=>Promise<void>}
type State={
    recording:boolean,blocked:boolean,working:boolean,readOnly:boolean,room?:Room
}
type Options={
    state:()=>State
    saving:()=>Promise<void>|undefined
    revisionAtRisk:()=>string|undefined
    saveDraft:()=>Promise<void>
    ask:(prompt:PortalPrompt)=>Promise<PortalChoice>
    navigate:(allowUnsaved:boolean)=>void
}

// Never end a collaboration until the user has approved it and their local
// changes are safe. Recheck after each asynchronous operation: edits and role
// changes can arrive while a draft is being encoded.
export async function returnToPortal(options:Options){
    let room=options.state().room
    let approvedTasks=false,discarded:string|undefined
    const check=()=>{
        const state=options.state()
        if(state.recording)throw Error('请先结束录音。')
        if(state.blocked)throw Error('请等待当前操作完成后再返回主站。')
        if(state.room?.session!==room?.session||state.room?.role!==room?.role)
            throw Error('协作状态已变化，请重新确认。')
        return state
    }
    check()
    const saving=options.saving()
    if(saving)await saving
    if(check().working){
        if(await options.ask('tasks')!=='continue')return
        approvedTasks=true
    }
    check()
    if(room){
        const choice=await options.ask(room.role==='owner'?'owner':'member')
        if(choice!=='continue')return
    }
    // A viewer's shared graph must never become a local draft merely by leaving.
    const protect=async()=>{
        while(!check().readOnly){
            const revision=options.revisionAtRisk()
            if(revision===undefined||revision===discarded)return true
            await options.saveDraft()
            check()
            const pending=options.revisionAtRisk()
            if(pending===undefined)return true
            if(pending!==revision)throw Error('工程已变化，请重新确认。')
            const choice=await options.ask('failed')
            if(choice==='retry')continue
            if(choice!=='discard')return false
            discarded=revision
            return true
        }
        return true
    }
    const ready=()=>{
        const state=check()
        const pending=options.revisionAtRisk()
        if(options.saving()||state.working&&!approvedTasks||!state.readOnly&&pending!==undefined&&pending!==discarded)
            throw Error('工程已变化，请重新确认。')
        return state
    }
    if(!await protect())return
    if(room){
        ready()
        await room.leave()
        room=undefined
        if(!await protect())return
    }
    const state=ready()
    options.navigate(state.readOnly||discarded!==undefined)
}
