import {Terminator} from '@opendaw/lib-std'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {paintMovingClip} from './lite-clip-paint'

// A single temporary view follows the pointer. The actual clip and its audio
// stay in the source lane until the gesture commits in SimpleTimeline.
export function timelineDragPreview(project:Project,region:Parameters<typeof paintMovingClip>[3],source:HTMLElement){
    const life=new Terminator()
    const node=document.createElement('div'),wave=document.createElement('canvas'),title=document.createElement('span')
    node.className='ft-st-preview is-edit is-moving'
    if(region instanceof AudioRegionBoxAdapter)
        node.style.setProperty('--tint',getComputedStyle(source).getPropertyValue('--tint'))
    node.setAttribute('aria-hidden','true')
    wave.className='ft-st-wave'
    title.textContent=source.querySelector('.ft-st-handle')?.textContent??''
    node.append(wave,title)
    const paint=paintMovingClip(node,wave,project,region,life)
    function copyMode(copy:boolean){
        source.classList.toggle('is-move-origin',!copy)
        node.classList.toggle('is-copy',copy)
    }
    const modifier=(e:KeyboardEvent)=>{
        if(e.key==='Alt'&&node.isConnected)copyMode(e.altKey)
    }
    window.addEventListener('keydown',modifier)
    window.addEventListener('keyup',modifier)
    function hide(){
        source.classList.remove('is-move-origin')
        node.remove()
    }
    return {
        node,hide,
        show(lane:HTMLElement,copy:boolean){
            const changed=node.parentElement!==lane
            if(changed){
                node.style.top=lane===source.parentElement?source.style.top:''
                lane.append(node)
            }
            copyMode(copy)
            paint(changed)
        },
        terminate(){
            window.removeEventListener('keydown',modifier)
            window.removeEventListener('keyup',modifier)
            life.terminate()
            hide()
        }
    }
}
