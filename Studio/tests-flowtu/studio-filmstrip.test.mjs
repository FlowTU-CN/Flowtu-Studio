import {test} from 'node:test'
import assert from 'node:assert/strict'
import {filmstripPlan,createStudioFilmstrip} from '../src/flowtu/StudioFilmstrip.ts'

const film={url:'blob:film',duration:10,offset:2,name:'Scene 01.mp4'}

test('Visible film frames follow the same seconds axis as the soundtrack',()=>{
    assert.deepEqual(filmstripPlan(film,40,0,600),{start:80,end:480,x:0,samples:[1000,3000,5000,7000,9000]})
    assert.equal(filmstripPlan(film,40,0,80),undefined)
    assert.equal(filmstripPlan(film,40,480,200),undefined)
    assert.equal(filmstripPlan(film,0,0,300),undefined)
    assert.equal(filmstripPlan({...film,duration:NaN},40,0,600),undefined)
    // A film starting 3 s early shows the remaining 7 s. Its first
    // partially visible cell samples only the visible half of the frame.
    assert.deepEqual(filmstripPlan({...film,offset:-3},40,0,600),{
        start:0,end:280,x:-40,samples:[3500,5000,7000,9000]
    })
    assert.equal(filmstripPlan({...film,offset:-10},40,0,600),undefined)
})
test('Zoom and horizontal scroll keep samples stable and bounded by the viewport',()=>{
    const long={...film,duration:7200}
    const at=filmstripPlan(long,160,900000,800)
    assert.ok(at.samples.length<=13)
    const next=filmstripPlan(long,160,900080,800)
    assert.equal(next.x,at.x+80)
    assert.deepEqual(next.samples.slice(0,-1),at.samples.slice(1))
    assert.equal(at.samples[0]/1000+film.offset,(at.x+at.start+40)/160)
    assert.deepEqual(filmstripPlan(film,80,0,200).samples,[500,1500])
    assert.deepEqual(filmstripPlan({...film,duration:.2},80,0,400).samples,[100])
})
function setup(t){
    const oldWindow=globalThis.window, oldDocument=globalThis.document
    t.after(()=>{
        if(oldWindow)globalThis.window=oldWindow
        else delete globalThis.window
        if(oldDocument)globalThis.document=oldDocument
        else delete globalThis.document
    })
    const oldClear=globalThis.clearTimeout
    const timers=new Map(), listeners=new Map()
    let key=0
    globalThis.window={setTimeout(fn,ms){timers.set(++key,{fn,ms});return key}}
    globalThis.clearTimeout=id=>timers.delete(id)
    t.after(()=>{globalThis.clearTimeout=oldClear})
    function advance(ms=45){
        const found=Array.from(timers).find(([,item])=>item.ms===ms)
        assert.ok(found,'expected queued task for '+ms+' ms')
        timers.delete(found[0]);found[1].fn()
    }
    const elements=new Map(), videos=[]
    function make(){
        return {style:{},classList:{toggle(){}},getContext(){return {drawImage(){}}}}
    }
    const row={...make(),querySelector(key){if(!elements.has(key))elements.set(key,make());return elements.get(key)}}
    globalThis.document={hidden:false,
        addEventListener(name,fn){listeners.set(name,fn)},
        removeEventListener(name,fn){if(listeners.get(name)===fn)listeners.delete(name)},
        createElement(tag){
        if(tag==='div')return row
        if(tag==='canvas')return make()
        assert.equal(tag,'video')
        const video={videoWidth:1280,videoHeight:720,readyState:2,load(){},removeAttribute(key){delete this[key]}}
        videos.push(video)
        return video
    }}
    const visible=on=>{document.hidden=!on;listeners.get('visibilitychange')()}
    const strip=createStudioFilmstrip()
    return {strip,videos,visible,advance,timers,listeners,row,elements}
}
test('Single thumbnail decoder is isolated, reused and released on replace, fold and close',t=>{
    const {strip,videos,advance: start,row,elements}=setup(t)
    assert.ok(row.hidden)
    strip.setPicture(film)
    strip.layout(40,0,600)
    start()
    const [first]=videos
    first.onloadedmetadata()
    assert.equal(first.currentTime,1)
    first.onseeked();start(0)
    assert.equal(first.currentTime,3)
    strip.highlight(5,8,20)
    assert.deepEqual(elements.get('i').style,{left:'25%',width:'15%'})
    strip.setPicture({...film})
    strip.layout(40,0,600)
    assert.equal(videos.length,1)
    const other={...film,url:'blob:other'}
    strip.setPicture(other)
    assert.equal(first.src,undefined)
    assert.equal(first.onseeked,null)
    strip.layout(40,0,600);start()
    assert.equal(videos[1].src,other.url)
    elements.get('button').onclick()
    assert.equal(videos[1].src,undefined)
    elements.get('button').onclick();start()
    assert.equal(videos[2].src,other.url)
    strip.dispose()
    assert.equal(videos[2].src,undefined)
    assert.ok(row.hidden)
})
test('Background tab releases a stalled seek and resumes only the missing frame cells',t=>{
    const {strip,videos,advance,visible,timers,listeners}=setup(t)
    strip.setPicture(film)
    strip.layout(40,0,600)
    advance()
    const first=videos[0]
    first.onloadedmetadata()
    first.onseeked();advance(0)
    assert.equal(first.currentTime,3)
    first.seeking=true
    visible(false)
    assert.equal(first.src,undefined)
    assert.equal(timers.size,0)
    visible(true)
    advance()
    const resumed=videos[1]
    resumed.onloadedmetadata()
    assert.equal(resumed.currentTime,3)
    resumed.oncanplay();advance(0)
    assert.equal(resumed.currentTime,5)
    advance(500);advance(0)
    assert.equal(resumed.currentTime,7)
    resumed.onseeked();advance(0)
    resumed.onseeked();advance(0)
    advance(4000)
    visible(false);visible(true)
    advance()
    assert.equal(videos.length,2,'cached frames should not cause new seeks')
    strip.dispose()
    assert.equal(listeners.size,0)
    assert.equal(timers.size,0)
})
test('A missed frame may retry once, never spins, and can recover on visibility',t=>{
    const {strip,videos,advance,visible,timers}=setup(t)
    visible(false)
    strip.setPicture(film)
    strip.layout(40,0,600)
    assert.equal(timers.size,0)
    visible(true)
    advance()
    videos[0].onloadedmetadata()
    videos[0].seeking=true
    advance(500)
    advance(8000)
    advance(200)
    videos[1].onerror()
    assert.equal(timers.size,0)
    visible(false);visible(true)
    advance()
    videos[2].onloadedmetadata()
    assert.equal(videos[2].currentTime,1)
    strip.dispose()
    assert.equal(timers.size,0)
})
