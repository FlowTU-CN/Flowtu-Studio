import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks,stripTypeScriptTypes} from 'node:module'
import {readFileSync} from 'node:fs'

// Exercise the actual drag view, viewport cache and painter with a synthetic
// two-channel region. No DAW session, browser, decoder or audio device needed.
const dependencies={
    '@opendaw/lib-std':`export class Terminator {
        items=[]
        own(item){this.items.push(item);return item}
        terminate(){this.items.forEach(item=>item.terminate())}
    }`,
    '@opendaw/studio-core':'export class TimelineRange {terminate(){}};export const AudioRenderer={},NotesRenderer={}',
    '@opendaw/studio-adapters':'export class AudioRegionBoxAdapter {}',
    '@opendaw/lib-dsp':`export const dbToGain=()=>1,LoopableRegion={
        locateLoops:(_,start,end)=>[{rawStart:0,resultStart:start,resultEnd:end}]
    }`,
    '@opendaw/lib-fusion':`export const PeaksPainter={
        renderPixelStrips:(ctx,peaks,channel,bounds)=>ctx.draws.push({channel,...bounds})
    }`,
    './crossfades':'export const curveProgress=()=>0',
    './studio-language':'export const tr=s=>s'
}
const hook=registerHooks({
    resolve(name,ctx,next){
        if(Object.hasOwn(dependencies,name))return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(dependencies[name])}
        return next(['./lite-clip-paint','./StudioWaveform'].includes(name)?name+'.ts':name,ctx)
    },
    load(url,ctx,next){
        if(!url.endsWith('/lite-clip-paint.ts'))return next(url,ctx)
        const source=stripTypeScriptTypes(readFileSync(new URL(url),'utf8'),{mode:'transform'})
        return {shortCircuit:true,format:'module',source}
    }
})
const [{timelineDragPreview},{AudioRegionBoxAdapter},{setWaveMode}]=await Promise.all([
    import('../src/flowtu/TimelineDragPreview.ts'),import('@opendaw/studio-adapters'),import('../src/flowtu/StudioWaveform.ts')
]).finally(()=>hook.deregister())

test('Drag paints real channel windows, follows track display, reuses the canvas and restores originals',t=>{
    const scroller={clientWidth:800,getBoundingClientRect:()=>({left:0})}
    const lane=trackId=>({dataset:{trackId},append(node){node.parentElement=this}})
    const a=lane('A'),b=lane('B')
    const context={draws:[],globalAlpha:1,clearRect(){},fillRect(){}}
    class Element {
        dataset={};style={setProperty(key,value){this[key]=value}};children=[];clientWidth=10000;clientHeight=52;left=-2000
        classList=Object.assign(new Set(),{
            toggle(name,value){if(value)this.add(name);else this.delete(name)},remove(name){this.delete(name)}
        })
        get isConnected(){return !!this.parentElement}
        append(...children){this.children.push(...children)}
        setAttribute(){}
        closest(selector){return selector==='.ft-st-scroll'?scroller:this.parentElement}
        getBoundingClientRect(){return {left:this.left}}
        getContext(){return context}
        querySelector(){return {textContent:'Guitar'}}
        remove(){this.parentElement=null}
    }
    const win=new EventTarget()
    const globals={
        devicePixelRatio:2,document:{createElement:()=>new Element()},window:win,
        getComputedStyle:element=>({color:'#fc8',getPropertyValue:key=>element.style[key]}),
        ResizeObserver:class{unobserve(){}disconnect(){}},
        IntersectionObserver:class{observe(){}unobserve(){}disconnect(){}}
    }
    for(const [key,value] of Object.entries(globals)){
        const old=globalThis[key]
        globalThis[key]=value
        t.after(()=>{if(old===undefined)delete globalThis[key];else globalThis[key]=old})
    }
    const source=new Element()
    a.append(source)
    source.style.top='84px'
    source.style['--tint']='#478bd6'
    const tempoMap={ppqnToSeconds:t=>t,secondsToPPQN:t=>t,intervalToSeconds:(a,b)=>b-a}
    let released=0
    const file={startInSeconds:0,endInSeconds:100,peaks:{unwrapOrNull:()=>({numChannels:2,numFrames:10000})},
        getOrCreateLoader:()=>({subscribe:()=>({terminate:()=>released++})})}
    const region=Object.assign(new AudioRegionBoxAdapter(),{
        box:{isAttached:()=>true},loopDuration:100,position:0,complete:100,fading:{in:0,out:0},
        optFile:{unwrapOrNull:()=>file,ifSome:fn=>fn(file)},observableOptPlayMode:{nonEmpty:()=>false},
        waveformOffset:{getValue:()=>0},gain:{getValue:()=>0}
    })
    setWaveMode('mono','B')
    const drag=timelineDragPreview({tempoMap},region,source)
    drag.show(a,false)
    const wave=drag.node.children[0]
    assert.equal(wave.width,(800+512)*2)
    assert.equal(wave.dataset.channels,'2')
    assert.equal(context.draws.length,2)
    assert.equal(drag.node.style.top,'84px')
    assert.ok(source.classList.has('is-move-origin'))
    drag.node.left=-2050
    drag.show(a,false)
    assert.equal(context.draws.length,2,'small moves reuse the existing backing store')
    drag.node.left=-5000
    drag.show(a,false)
    assert.equal(context.draws.length,4)
    assert.ok(context.draws[2].u0>context.draws[0].u0,'revealed audio is painted at high zoom')
    drag.show(b,true)
    assert.equal(drag.node.style['--tint'],'#478bd6')
    assert.equal(wave.dataset.channels,'1')
    assert.equal(drag.node.style.top,'')
    assert.equal(source.classList.size,0)
    assert.ok(drag.node.classList.has('is-copy'))
    win.dispatchEvent(Object.assign(new Event('keyup'),{key:'Alt',altKey:false}))
    assert.ok(source.classList.has('is-move-origin'))
    drag.hide()
    assert.equal(source.classList.size,0)
    assert.ok(!drag.node.isConnected)
    drag.show(a,false)
    drag.terminate()
    assert.equal(source.classList.size,0)
    assert.ok(!drag.node.isConnected)
    assert.equal(released,1)
    assert.equal(region.position,0)
})
