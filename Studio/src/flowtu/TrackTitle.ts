import {TrackType} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {liteTracks} from './lite-track-edit'
import {clearTrackLabel,displayNames} from './NightFerryLabels'
import {setMidiTrackName,studioTrackName} from './track-name'
import {caption} from './workbench-copy'

type Row=ReturnType<typeof liteTracks>[number]
type Actions={
    canEdit:()=>boolean
    focus:()=>void
    hasSelection:()=>boolean
    attempt:(edit:()=>void)=>void
}

/** The name and the context menu share one editor. The rest of the track
 * header keeps its usual double-click action for opening a clip. */
export function installTrackTitle(title:HTMLButtonElement,p:Project,row:Row,actions:Actions){
    let field:HTMLInputElement|undefined, pending:ReturnType<typeof setTimeout>|undefined
    const doc=title.ownerDocument
    const cancelClick=()=>{
        clearTimeout(pending)
        doc.removeEventListener('pointerdown',cancelClick,true)
    }
    const editable=()=>actions.canEdit()&&row.track.box.isAttached()&&row.unit.box.isAttached()
    const source=()=>studioTrackName(row.unit,row.track.type)
    const edit=()=>{
        cancelClick()
        if(field||!title.isConnected||!editable())return
        // Lane numbers are display suffixes. Only edit the shared track name.
        const original=source(),initial=displayNames(p)(row.id,original)
        const input=field=doc.createElement('input')
        input.className='ft-st-title ft-st-rename'
        input.type='text'
        input.maxLength=96
        input.value=initial
        input.autocomplete='off'
        input.spellcheck=false
        input.setAttribute('aria-label',caption('Track name'))
        const finish=(save:boolean,refocus:boolean)=>{
            if(field!==input)return
            field=undefined
            input.onblur=null
            const name=input.value.trim()
            input.replaceWith(title)
            if(refocus)title.focus({preventScroll:true})
            if(!save||!name||name===initial||!title.isConnected||!editable()||source()!==original)return
            actions.attempt(()=>p.editing.modify(()=>{
                clearTrackLabel(p,row.id)
                if(row.track.type===TrackType.Notes)setMidiTrackName(row.unit.box,name)
                else row.unit.input.label=name
            },true))
        }
        let composing=false
        input.addEventListener('compositionstart',()=>{composing=true})
        input.addEventListener('compositionend',()=>{composing=false})
        input.onkeydown=e=>{
            e.stopPropagation()
            if(composing||e.isComposing||e.keyCode===229)return
            if(e.key==='Enter'||e.key==='Escape'){
                e.preventDefault()
                finish(e.key==='Enter',true)
            }
        }
        input.onblur=()=>finish(true,false)
        for(const type of ['click','dblclick','contextmenu'])input.addEventListener(type,e=>e.stopPropagation())
        title.replaceWith(input)
        input.focus({preventScroll:true})
        input.select()
    }
    title.setAttribute('aria-keyshortcuts','F2')
    title.onmouseenter=()=>{title.title=title.textContent+(editable()?' · '+caption('双击重命名轨道'):'')}
    title.onkeydown=e=>{
        if(e.key==='F2'&&!e.isComposing){e.preventDefault();e.stopPropagation();edit()}
    }
    title.onclick=e=>{
        e.stopPropagation()
        cancelClick()
        if(e.detail>1)return
        if(!e.detail||!actions.hasSelection()){actions.focus();return}
        // A first click must not transfer a selected phrase to a different track
        // while the user is double-clicking its name.
        doc.addEventListener('pointerdown',cancelClick,true)
        pending=setTimeout(()=>{cancelClick();if(title.isConnected)actions.focus()},400)
    }
    title.ondblclick=e=>{e.preventDefault();e.stopPropagation();edit()}
    return {edit,terminate(){
        cancelClick()
        if(field)field.onblur=null
        field=undefined
    }}
}
