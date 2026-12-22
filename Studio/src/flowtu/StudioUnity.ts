// Capture before native range tracking so a reset doesn't first jump to the
// mouse coordinate. A single gesture must undo to the previous gain.
export function installUnity(control:HTMLElement,reset:()=>void){
    const apply=(event:Event)=>{
        event.preventDefault()
        event.stopImmediatePropagation()
        if(!control.matches(':disabled')&&!control.closest('[data-readonly]'))reset()
    }
    control.addEventListener('pointerdown',event=>{
        if(event.button===0&&(event.metaKey||event.ctrlKey))apply(event)
    },true)
    control.addEventListener('mousedown',event=>{
        if(event.button===0&&(event.metaKey||event.ctrlKey))event.preventDefault()
    },true)
    control.addEventListener('keydown',event=>{
        if(event.key==='0'&&!event.altKey&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey)apply(event)
    },true)
}
