import {editorView,readFilmState,type EditorView,type FilmState} from './film-memory'
import {accountOwner,cloudLibrary,guestOwner,type ProjectEntry} from './project-library'
import {portalSession} from './studio-transport.mjs'

// A tab reload reopens its own document. A new tab uses the last active document on this device.
// Only identifiers and view coordinates are shared across tabs. No credentials are stored.
export async function studioResume(){
    let session=portalSession()
    const status=session?await cloudLibrary():undefined
    let owner=status?.kind==='online'?accountOwner(status.library.accountId):session?undefined:guestOwner
    const storageKey=()=> 'flowtu.studio.resume.v1.'+owner
    const current=()=>!!owner&&portalSession()===session
    let checking=false,nextCheck=0,last=''
    async function revalidate(){
        if(current()||checking||Date.now()<nextCheck)return
        const next=portalSession()
        if(!next||(!owner&&next!==session))return
        checking=true;nextCheck=Date.now()+30000
        try{
            const result=await cloudLibrary()
            if(result.kind!=='online'||portalSession()!==next)return
            const verified=accountOwner(result.library.accountId)
            if(owner&&owner!==verified)return
            owner=verified;session=next
            return verified
        }finally{checking=false}
    }
    function previous(){
        const key=storageKey()
        if(!current())return
        try{
            const raw=sessionStorage.getItem(key)??localStorage.getItem(key)
            if(!raw)return
            const item=JSON.parse(raw)
            if(typeof item?.id!=='string'||item.id.length>128||!item.id)return
            return {id:item.id as string,view:editorView(item.view),version:item.version}
        }catch{return}
    }
    function remember(item:ProjectEntry,view?:EditorView){
        const key=storageKey()
        if(!current()||item.owner!==owner)return
        const value=JSON.stringify({id:item.id,version:item.version,view})
        if(last===value)return
        try{
            sessionStorage.setItem(key,value)
            if(!document.hidden||!last||localStorage.getItem(key)===last)localStorage.setItem(key,value)
            last=value
        }catch{/* Private mode may disable storage. The project library remains available. */}
    }
    function forget(){
        const key=storageKey()
        if(!current())return
        try{
            sessionStorage.removeItem(key)
            if(!last||localStorage.getItem(key)===last)localStorage.removeItem(key)
            last=''
        }catch{}
    }
    // A fast refresh can interrupt an IndexedDB transaction. Keep only that tab's pending notes,
    // and apply them only to the exact checkpoint from which they were edited.
    function pending(item:ProjectEntry,notes:FilmState){
        if(!current()||item.owner!==owner)return
        try{sessionStorage.setItem(storageKey()+'.pending',JSON.stringify({id:item.id,version:item.version,notes}))}catch{}
    }
    function recover(item:ProjectEntry){
        if(!current()||item.owner!==owner)return
        try{
            const data=JSON.parse(sessionStorage.getItem(storageKey()+'.pending')??'null')
            if(data?.id===item.id&&data.version===item.version)return readFilmState(data.notes)
        }catch{}
        return undefined
    }
    function clearPending(){
        try{sessionStorage.removeItem(storageKey()+'.pending')}catch{}
    }
    return {get owner(){return owner},revalidate,current,previous,remember,forget,pending,recover,clearPending,status}
}
