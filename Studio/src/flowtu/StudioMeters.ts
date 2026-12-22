import {gainToDb} from '@opendaw/lib-dsp'
import {AudioUnitBoxAdapter, EngineAddresses} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {Terminable} from '@opendaw/lib-std'

// Peak is the maximum observed since the last paint, separate from the
// falling display bars. A decaying bar must not re-trigger a reset peak.
type Paint = (leftDb:number, rightDb:number, peakDb:number, now:number) => void
const meters = new WeakMap<Project,Map<AudioUnitBoxAdapter,ReturnType<typeof channel>>>()
const gain = (value:number) => Number.isFinite(value) && value > 0 ? value : 0
const floor = (db:number) => db <= -96 ? -Infinity : db

function channel(p:Project,unit:AudioUnitBoxAdapter) {
    const views = new Set<Paint>()
    let left = -Infinity, right = -Infinity, l = 0, r = 0
    let last = -Infinity, playing = false, silent = unit.namedParameter.mute.getControlledValue()
    function clear() {
        last = -Infinity
        l = r = 0
        left = right = -Infinity
        for (const paint of views) paint(left,right,-Infinity,0)
    }
    function setSilent(value:boolean) {
        if (value && !silent) clear()
        silent = value
    }
    const lifetime = Terminable.many(
        // The global stream measures the actual engine output after processing.
        p.liveStreamReceiver.subscribeFloats(unit.isOutput ? EngineAddresses.PEAKS : unit.address, values=>{
            if (!playing || silent) return
            // The receiver reuses the same array. Keep only the two peaks.
            l = Math.max(l,gain(values[0]))
            r = Math.max(r,gain(values[1] ?? values[0]))
        }),
        // Native virtual solo includes instruments upstream of a soloed bus.
        // A downstream bus may still pass a soloed track, so let its measured
        // signal (including effect tails) drive it unless explicitly muted.
        unit.isInstrument ? p.mixer.registerChannelStrip(unit,{silent:setSilent}) :
            unit.namedParameter.mute.subscribe(owner=>setSilent(owner.getControlledValue()))
    )
    function tick(on:boolean, now:number) {
        if (on !== playing) {
            playing = on
            clear()
        }
        if (!playing || silent || now-last < 32) return
        const fall = (now-last)*.068
        last = now
        const a = floor(gainToDb(l)), b = floor(gainToDb(r))
        l = r = 0
        if (a === -Infinity && b === -Infinity && left === -Infinity && right === -Infinity) return
        left = floor(Math.max(a,left-fall))
        right = floor(Math.max(b,right-fall))
        for (const paint of views) paint(left,right,Math.max(a,b),now)
    }
    return {views,tick,lifetime}
}

/** The toolbar, timeline lanes and mixer share one subscription per audio unit. */
export function watchStudioMeter(p:Project,unit:AudioUnitBoxAdapter,paint:Paint) {
    let graph = meters.get(p)
    if (!graph) meters.set(p,graph = new Map())
    let source = graph.get(unit)
    if (!source) graph.set(unit,source = channel(p,unit))
    const {views,lifetime} = source
    views.add(paint)
    paint(-Infinity,-Infinity,-Infinity,0)
    return Terminable.create(()=>{
        views.delete(paint)
        if (!views.size) {
            lifetime.terminate()
            graph.delete(unit)
        }
    })
}

// Reuse the existing transport frame. No independent animation clocks per lane.
export function paintStudioMeters(p:Project,playing:boolean,now=performance.now()) {
    const graph = meters.get(p)
    if (graph) for (const meter of graph.values()) meter.tick(playing,now)
}

export function meterBars(first:HTMLElement,second:HTMLElement,vertical=false) {
    const bars = [first,second], used = [-1,-1]
    const draw = (index:number,db:number)=>{
        const inset = Math.round((1-AudioUnitBoxAdapter.VolumeMapper.x(db))*1000)/10
        if (used[index] === inset) return
        used[index] = inset
        bars[index].style.clipPath = vertical ? 'inset('+inset+'% 0 0)' : 'inset(0 '+inset+'% 0 0)'
    }
    return (left:number,right:number)=>{
        draw(0,left)
        draw(1,right)
    }
}

/** Put true L/R bars behind the existing, keyboard-accessible fader thumb. */
export function meterFader(p:Project,unit:AudioUnitBoxAdapter,fader:HTMLInputElement,readout?:HTMLElement) {
    const wrap = document.createElement('span')
    wrap.className = 'ft-meter-fader'
    const left = document.createElement('i'), right = document.createElement('i')
    const bars = meterBars(left,right)
    fader.before(wrap)
    wrap.append(left,right,fader)
    let next = 0, peak = -Infinity
    const subscription = watchStudioMeter(p,unit,(l,r,raw,now)=>{
        bars(l,r)
        if (!readout) return
        peak = Math.max(peak,raw)
        const clear = l === -Infinity && r === -Infinity
        if (!clear && now < next && peak <= 0) return
        const value = clear ? -Infinity : Number.isFinite(peak) ? peak : Math.max(l,r)
        const text = Number.isFinite(value) ? (value > 0 ? '+' : '') + value.toFixed(1) : '−∞'
        if (text !== readout.textContent) readout.textContent = text
        readout.classList.toggle('ft-meter-over',value > 0)
        peak = -Infinity
        next = clear ? 0 : now+140
    })
    return Terminable.create(()=>{
        subscription.terminate()
        wrap.replaceWith(fader)
        if (readout) {
            readout.textContent = '−∞'
            readout.classList.remove('ft-meter-over')
        }
    })
}
