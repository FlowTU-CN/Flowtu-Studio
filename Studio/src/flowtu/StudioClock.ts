import {formatTimelineTime,getFrameRate} from './time-format.ts'
import type {TimeSettings} from './time-settings'

/** Only the toolbar's decimal clock runs at 10 Hz. Use the transport position
 * directly so loops and seeks display immediately, even within one paint cycle. */
export function createStudioClock(output:HTMLElement) {
    const whole=output.ownerDocument.createTextNode('')
    const fraction=output.ownerDocument.createElement('span')
    output.setAttribute('aria-live','off')
    output.replaceChildren(whole,fraction)
    let previousTenth=-1
    return (seconds:number,playing:boolean,{display,fps}:Readonly<TimeSettings>)=>{
        const compact=playing&&display==='time'
        if(compact){
            const safe=Number.isFinite(seconds)?Math.max(0,seconds):0
            const tenth=Math.floor(safe*10+1e-7)
            if(tenth===previousTenth)return
            previousTenth=tenth
            seconds=tenth/10
        }else previousTenth=-1

        // Keep frame/timecode rounding, fractional frame rates and paused
        // millisecond carry identical to the other Studio time displays.
        const stamp=formatTimelineTime(seconds,display,getFrameRate(fps))
        const split=stamp.lastIndexOf(display==='timecode'?':':'.')
        const start=display==='time'&&stamp.startsWith('00:')?3:0
        const main=stamp.slice(start,split)
        const tail=compact?stamp.slice(split,split+2):stamp.slice(split)
        if(whole.data!==main)whole.data=main
        if(fraction.textContent!==tail)fraction.textContent=tail
    }
}
