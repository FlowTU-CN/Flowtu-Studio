import {test} from 'node:test'
import assert from 'node:assert/strict'
import {areaTime,barSpan,areaDescription,clickTarget,coveringClip,resizeArea} from '../src/flowtu/StudioArea.ts'
import {generationPulse} from '../src/flowtu/GenerationPulse.ts'

const project={
    // At beat 4, tempo changes from 120 to 60 BPM and meter from 4/4 to 3/4.
    tempoMap:{secondsToPPQN:s=>s<=2?s*960:1920+(s-2)*480,ppqnToSeconds:t=>t<=1920?t/960:2+(t-1920)/480},
    timelineBoxAdapter:{signatureTrack:{barLengthAt:t=>t<1920?1920:1440}}
}

test('Length presets stay anchored to their pulse through tempo and meter changes',()=>{
    assert.deepEqual(barSpan(project,0,1),{start:0,end:2})
    assert.deepEqual(barSpan(project,0,2),{start:0,end:5})
    assert.deepEqual(barSpan(project,2.25,4),{start:2.25,end:14.25})
    assert.equal(areaDescription(project,{start:2.25,end:14.25}).length,'4 小节')
    assert.equal(areaDescription(project,{start:2.25,end:3.73}).length,'1.48 秒')
    assert.equal(areaTime(59.9997),'1:00')
    assert.equal(areaTime(60.01),'1:00.01')
    assert.throws(()=>barSpan(project,5,-1))
})
test('Blank clicks and drags snapped to a point never create an insertion range',()=>{
    for(const at of [0,.001,2,14.25]){
        assert.deepEqual(clickTarget(at),{start:at,end:at,seek:at})
        assert.deepEqual(clickTarget(at,undefined,at+.01),{start:at,end:at,seek:at})
    }
})
test('Clicking audio or MIDI focuses the actual clip and locates inside the cut',()=>{
    const guitar={id:'guitar',start:1,end:8}
    assert.deepEqual(clickTarget(2,guitar,2.07),{start:1,end:8,seek:2})
    assert.deepEqual(clickTarget(8,guitar,7.875),{start:1,end:8,seek:7.875})
    assert.deepEqual(clickTarget(0,guitar,1.01),{start:1,end:8,seek:1})
    assert.deepEqual(clickTarget(3,{id:'fill',start:3,end:3.5},3.01),{start:3,end:3.5,seek:3})
})
test('After a resize, the work area retains the source only when contained in one clip',()=>{
    const main={id:'main',start:0,end:4.9999}, fill={id:'fill',start:4,end:5}, next={id:'next',start:5,end:12}
    const clips=[main,fill,next]
    assert.equal(coveringClip(project,clips,2,5),main)
    assert.equal(coveringClip(project,clips,4,5,'fill'),fill)
    assert.equal(coveringClip(project,clips,4,5),undefined)
    assert.equal(coveringClip(project,clips,4,6,'main'),undefined)
    assert.equal(coveringClip(project,clips,5,6),next)
    assert.equal(coveringClip(project,clips,13,14),undefined)
})
test('Length presets keep the clip and work area anchor across playhead motion and a meter change',()=>{
    const source={id:'source',start:0,end:8}, adjacent={id:'next',start:8,end:19}
    const clips=[source,adjacent]
    const selected={start:0,end:2,trackId:'a',clipId:source.id}
    assert.deepEqual(resizeArea(project,selected,clips,11,2),{start:0,end:5,clip:source,placement:undefined})
    assert.deepEqual(resizeArea(project,selected,clips,11,4),{start:0,end:11,clip:undefined,placement:undefined})
    assert.equal(resizeArea(project,{...selected,end:11,clipId:undefined},clips,11,2).clip,source)
    const blank={trackId:'a',start:0,end:1,placement:'insert'}
    assert.deepEqual(resizeArea(project,blank,clips,11,1),{start:0,end:2,clip:undefined,placement:'insert'})
    assert.equal(resizeArea(project,{trackId:'a',start:0,end:0},clips,11,1).clip,adjacent)
    assert.equal(resizeArea(project,{start:0,end:0},[],11,1).placement,'footer')
})
test('The job keeps its original selection, resizes with zoom, and cleans up on both cancel and finish',t=>{
    const host=()=>({children:new Set(),append(node){node.parentElement=this;this.children.add(node)}})
    const createElement=()=>({style:{},setAttribute(){},remove(){this.parentElement?.children.delete(this);this.parentElement=null}})
    const before=globalThis.document
    globalThis.document={createElement}
    t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before})
    const lane=host(),domain=host(),footer=host()
    const lanes=new Map([['a',lane]])
    let extent=20
    const pulse=generationPulse(lanes,domain,footer,()=>extent)
    const area={placement:'insert',trackId:'a',start:5,end:7}
    const done=pulse.begin(area,'MIDI')
    const [node]=lane.children
    assert.equal(node.style.left,'25%')
    assert.match(node.innerHTML,/flowtu-icon/)
    area.start=8;area.trackId='b'
    extent=40;pulse.draw()
    assert.equal(node.style.left,'12.5%')
    assert.equal(node.style.width,'5%')
    const end=pulse.begin({start:2,end:6,placement:'footer'},'Audio')
    assert.equal(footer.children.size,1)
    assert.equal(domain.children.size,0)
    done()
    assert.equal(lane.children.size,0)
    pulse.clear()
    assert.equal(footer.children.size,0)
    end()
})

test('Lyria redraw reserves a separate row below its source and never moves the source pulse',t=>{
    const before=globalThis.document
    const node=()=>({style:{},children:[],setAttribute(){},scrollIntoView(){},
        append(...nodes){for(const item of nodes){item.parentElement=this;this.children.push(item)}},
        after(item){this.nextElementSibling=item;item.anchor=this},
        remove(){if(this.anchor)this.anchor.nextElementSibling=null}})
    globalThis.document={createElement:node}
    t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before})
    const track=node(),lane=node()
    track.append(lane)
    const lanes=new Map([['a',lane]])
    let extent=20
    const pulse=generationPulse(lanes,node(),node(),()=>extent)
    const area={trackId:'a',clipId:'part',start:5,end:7}
    const finish=pulse.begin(area,'Redraw',true)
    const slot=track.nextElementSibling
    assert.equal(lane.children.length,0)
    const indicator=slot.children[1].children[0]
    assert.equal(indicator.style.left,'25%')
    assert.equal(indicator.style.width,'10%')
    area.start=2
    extent=40
    pulse.draw()
    assert.equal(indicator.style.left,'12.5%')
    finish()
    assert.equal(track.nextElementSibling,null)
    pulse.begin(area,'Redraw',true)
    lanes.clear()
    pulse.draw()
    assert.equal(track.nextElementSibling,null)
    pulse.clear()
})
