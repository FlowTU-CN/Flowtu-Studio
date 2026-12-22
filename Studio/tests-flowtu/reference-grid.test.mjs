import test from 'node:test'
import assert from 'node:assert/strict'
import {initialScore,planAlignment,referenceGuide,downbeatsOf,firstSound,planReferenceTake} from '../src/flowtu/ReferenceGrid.ts'

const close=(x,y)=>assert.ok(Math.abs(x-y)<.00001,x+' ≠ '+y)
const rhythm=(downbeats,bpm=100)=>({bpm,downbeats,confidence:.97,beats:downbeats.flatMap(t=>[t,t+60/bpm,t+120/bpm]),meters:[{numerator:4,denominator:4}]})
const time=(n=4)=>initialScore(n*2.4,100,4,4)
test('Night Ferry: reject a predicted downbeat in 6.27s of padding and retain the signed clock',()=>{
    const heard=rhythm([4.42,6.28,8.68,11.06,13.46,15.28],99.45)
    const audio=[new Float32Array(18384),new Float32Array(18384)]
    audio[0][92]=.07
    audio[0].fill(.04,6267,15980)
    audio[1].fill(-.04,6267,15980)
    const buffer={length:18384,sampleRate:1000,numberOfChannels:2,getChannelData:i=>audio[i]}
    assert.equal(firstSound(buffer,.5),undefined)
    const attack=firstSound(buffer,8.8)
    close(attack,6.265)
    const p=planReferenceTake(time(),heard,18.384,.01,attack)
    close(p.offset,6.255)
    close(p.markers.at(-1).source,18.384-p.offset)
    assert.equal(p.count,4)
    assert.equal(p.stretch,false)
})
test('Do not infer padding for intentional rests, pickups, short returns or an unconfirmed attack',()=>{
    const heard=rhythm([4.42,6.28,8.68,11.06,13.46,15.28],99.45)
    for(const [s,d,source,attack] of [
        [time(),18,.8,6.26],[time(),18,undefined,6.26],[time(),12,0,6.26],
        [time(),18,0,5.4],[initialScore(9.6,100,4,4,.3),18,0,6.26]
    ]) assert.deepEqual(planReferenceTake(s,heard,d,source,attack),planAlignment(s,heard,d))
    assert.equal(planReferenceTake(time(),{...heard,confidence:.1},18,0,6.26),undefined)
})
test('The imported original keeps its own pickup and the new downbeats match its bar lines',()=>{
    const s=initialScore(9.6,100,4,4,.1)
    const p=planAlignment(s,rhythm([.84,3.24,5.64,8.04]),10)
    close(p.offset,.74)
    close(downbeatsOf(s)[1],2.5)
    assert.equal(p.stretch,false)
})
test('A leading silence is trimmed without warping the groove, detector jitter is ignored',()=>{
    const s=time()
    const p=planAlignment(s,rhythm([.1,2.5,4.9,7.28]),9.6)
    close(p.offset,.1)
    assert.equal(p.stretch,false)
    assert.equal(p.count,4)
    assert.match(referenceGuide(s),/0, 2.4, 4.8, 7.2/)
    assert.match(referenceGuide({...s,chords:[{start:0,end:1.2,name:'Am7'},{start:1.2,end:2.4,name:'B7'}]}),/0 Am7, 1.2 B7/)
})
test('Respect a pickup or a mid-bar start. Never move the first downbeat to clip zero',()=>{
    const s=time()
    s.beats=s.beats.map(b=>({...b,start:b.start-.6,end:b.end-.6})).filter(b=>b.end>0)
    const p=planAlignment(s,rhythm([1.5,3.9,6.3]),9.6)
    close(p.offset,-.3)
    close(downbeatsOf(s)[0],1.8)
    assert.equal(p.stretch,false)
})
test('Detect bar drift and build source vs destination markers instead of varispeed',()=>{
    const p=planAlignment(time(),rhythm([.16,2.66,5.16,7.66],96),10)
    assert.equal(p.stretch,true)
    close(p.offset,.16)
    close(p.markers[1].source,2.5)
    close(p.markers[1].target,2.4)
    close(p.markers.at(-1).target,9.84*96/100)
})
test('A dropped downbeat does not shift subsequent bars. Variable tempo follows authored bar lines',()=>{
    const s=time(5)
    const p=planAlignment(s,rhythm([.2,2.6,7.4,9.8]),12)
    close(p.offset,.2)
    assert.equal(p.count,4)
    assert.equal(p.stretch,false)
    const varied={...s,beats:[0,2.4,4.6,6.8,9].map((start,i)=>({start,end:start+.5,down:true,bar:i+1}))}
    const w=planAlignment(varied,rhythm([0,2.4,4.8,7.2,9.6]),12)
    assert.equal(w.stretch,true)
    close(w.markers[3].target,6.8)
    close(w.markers[3].source,7.2)
})
test('A missing first attack, low confidence, meter mismatch and no downbeats stay safe',()=>{
    const p=planAlignment(time(),rhythm([2.5,4.9,7.3]),9.6)
    close(p.offset,.1)
    const data=rhythm([0,2.4,4.8])
    assert.equal(planAlignment(time(),{...data,confidence:.22},9),undefined)
    assert.equal(planAlignment(time(),{...data,downbeats:[]},9),undefined)
    assert.equal(planAlignment(initialScore(10,100,3,4),data,9),undefined)
})
