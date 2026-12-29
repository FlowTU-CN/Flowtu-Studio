import assert from 'node:assert/strict'
import test from 'node:test'
import {planEffects,suggestedEffects,effectSeconds,assignEffects} from '../src/flowtu/sfx-plan.ts'
test('only one ambient layer and no double offset in later video chunks',()=>{
    const parts=[{soundscape:'rain',cues:[{start:2,end:3.5,sfx:'steps',music:'music'}]},
        {soundscape:'rain',cues:[{start:91,end:93,sfx:'door'}]}]
    const rows=suggestedEffects(parts,100)
    assert.equal(rows.length,3)
    const batch=planEffects(rows,42,100,true)
    assert.deepEqual(batch.map(e=>e.startMs),[42000,44000,133000])
    assert.deepEqual(batch.map(e=>e.durationMs),[100000,1500,2000])
    assert.equal(effectSeconds(batch),104)
    assert.ok(!JSON.stringify(batch).includes('music'))
    rows[1].enabled=false
    assert.equal(planEffects(rows,42,100,true).length,2)
})
test('no blank, negative, oversized or out-of-video events',()=>{
    const d={name:'门',offset:0,length:1.5,enabled:true,prompt:'门铃'}
    for(const diff of [{prompt:' '},{offset:NaN},{offset:-1},{length:4},{length:0},{enabled:false}]){
        assert.throws(()=>planEffects([{...d,...diff}],0,3))
    }
    assert.throws(()=>planEffects(Array(13).fill(d),0))
    assert.throws(()=>planEffects(Array(3).fill({...d,length:250}),0))
    assert.equal(planEffects([d],0,3,false,true)[0].prompt,'门铃')
})
test('independent actions in one shot override broad cues and allow overlap',()=>{
    const parts=[{soundscape:'room',cues:[{start:0,end:6,sfx:'both'}],events:[
        {start:1,end:2,prompt:'key',name:'A'},{start:1.3,end:2.5,prompt:'door',name:'B'}]}]
    const events=planEffects(suggestedEffects(parts,6),40,6,true)
    assert.deepEqual(events.map(e=>e.startMs),[40000,41000,41300])
    assert.deepEqual(events.map(e=>e.durationMs),[6000,1000,1200])
    assert.equal(suggestedEffects([{...parts[0],events:[]}],6).length,1)
})

const event=(eventId,startMs,durationMs)=>({eventId,startMs,durationMs,prompt:'门铃',name:eventId})
test('each event has its own named track in timeline order even when adjacent, overlapping or separated',()=>{
    const items=[event('late',5000,500),event('first',0,2000),event('overlap',500,2200),event('next',2000,1500)]
    const layout=assignEffects(items)
    assert.deepEqual([...layout.keys()],['first','overlap','next','late'])
    const lanes=[...layout.values()].map(a=>a.lane)
    assert.equal(new Set(lanes).size,items.length)
    assert.deepEqual(lanes.map(l=>l.label),['first','overlap','next','late'])
    assert.deepEqual(items.map(e=>e.eventId),['late','first','overlap','next'])
})
test('ambient and identically named actions have separate placeholders and track IDs',()=>{
    const [ambient]=planEffects([{ambient:true,enabled:true,name:'改名',prompt:'雨声',offset:0,length:.7}],0,2,true)
    const layout=assignEffects([{...ambient,eventId:'rain'},...['a','b'].map(id=>({...event(id,0,500),name:'风声'}))])
    assert.equal(layout.get('rain').lane.kind,'ambient')
    assert.equal(layout.get('rain').lane.label,'改名')
    layout.get('b').lane.trackId='completed-first'
    assert.equal(layout.get('a').lane.trackId,undefined)
    assert.equal(layout.get('rain').lane.trackId,undefined)
})
test('adding a result again or starting another batch always reserves fresh tracks',()=>{
    const items=Array.from({length:12},(_,i)=>event(String(i),i*500,200))
    const initial=assignEffects(items)
    const lanes=[...initial.values()].map(a=>a.lane)
    assert.equal(new Set(lanes).size,12)
    lanes.forEach((lane,i)=>lane.trackId='existing-'+i)
    const added=assignEffects([items[0]]).get('0').lane
    assert.equal(added.trackId,undefined)
    assert.equal(added.label,lanes[0].label)
    assert.equal(lanes[0].trackId,'existing-0')
})
