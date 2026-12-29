// Consume the single-use fragment before the project router initializes.
function takeFragment(){
    const invite=location.hash.match(/^#join=([A-Za-z0-9_-]{43})$/)?.[1]
    if(invite)history.replaceState(history.state,'',location.pathname+location.search)
    return invite
}
let pending=takeFragment()
export function hasPendingRoomLink(){return !!pending}
export function consumeRoomLink(){
    const value=takeFragment()??pending
    pending=undefined
    return value
}
export const readOnlyDialogs='.ft-room,dialog.ft-project-library[data-portal]'
// Surface registers global shortcuts at boot, before the Studio UI mounts.
window.addEventListener('keydown',event=>{
    if(!document.querySelector('.ft-simple[data-readonly]')||event.isComposing)return
    const target=event.target instanceof Element?event.target:null
    if(target?.closest(readOnlyDialogs+',button[data-do=portal]')){event.stopImmediatePropagation();return}
    if(event.metaKey||event.ctrlKey){
        if(['r','w','t','l','+','-','0'].includes(event.key.toLowerCase()))return
    }
    event.stopImmediatePropagation()
    if(event.key==='Tab')return
    if(event.key==='Enter'&&target?.closest('button:focus-visible'))return
    event.preventDefault()
    if(!event.repeat&&(event.code==='Space'||event.key==='Enter')){
        document.querySelector<HTMLButtonElement>(event.code==='Space'?'.ft-simple [data-do=play]':'.ft-simple [data-do=start]')?.click()
    }
},true)
