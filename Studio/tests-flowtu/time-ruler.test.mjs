import assert from 'node:assert/strict'
import test from 'node:test'
import {timeAtTick,timeMarks,timeStepMs} from '../src/flowtu/time-ruler.ts'

test('seeking the time strip aligns near elapsed ticks, independent of musical pickups',()=>{
    const step=timeStepMs(2000,100,600)
    assert.equal(step,5000)
    assert.equal(timeAtTick(10.05,step,20),10)
    assert.equal(timeAtTick(9.7,step,20),9.7)
    assert.equal(timeAtTick(10.05,step,500),10.05)
    assert.equal(timeAtTick(3600.01101,1,8000),3600.011)
})

test('absolute time uses familiar steps and leaves at least 60 px per label',()=>{
    for(const step of [1,2,5,10,15,30,60,120,300,600,900,1800,3600]){
        const marks=timeMarks(600,step*10,0,600)
        assert.deepEqual(marks[0],{x:0,label:'0:00'})
        assert.equal(marks.length,10)
        for(const [i,mark] of marks.entries()){
            assert.equal(mark.x,i*60)
            assert.equal(mark.label.split(':').reduce((time,value)=>time*60+Number(value),0),i*step)
        }
    }
})

test('fractional labels stay exact and carry cleanly into minutes and hours',()=>{
    assert.deepEqual(timeMarks(600,5,0,600).slice(0,4).map(m=>m.label),['0:00','0:00.5','0:01','0:01.5'])
    const minutes=timeMarks(61000,61,60000,200)
    assert.deepEqual(minutes.slice(0,4).map(m=>m.label),['0:59.8','0:59.9','1:00','1:00.1'])
    const hours=timeMarks(3601*80000,3601,3600*80000,160)
    assert.deepEqual(hours.slice(0,5).map(m=>m.label),['59:59.998','59:59.999','1:00:00','1:00:00.001','1:00:00.002'])
    assert.ok(timeMarks(9000,90000,8640,400).some(m=>m.label==='24:00:00'))
})

test('panning retains absolute ticks and buffers one viewport in both directions',()=>{
    const first=timeMarks(2_000_000,20000,50000,600)
    assert.equal(first[0].x,49400)
    assert.equal(first.at(-1).x,51200)
    assert.equal(first.length,19)
    const next=timeMarks(2_000_000,20000,50120,600)
    assert.deepEqual(next.filter(m=>m.x<=51200),first.filter(m=>m.x>=49520))
    assert.deepEqual(timeMarks(2000,20,-50,500),timeMarks(2000,20,0,500))
    assert.deepEqual(timeMarks(2000,20,3000,500),timeMarks(2000,20,1500,500))
})

test('tempo changes move bars but never change the spacing per elapsed second',()=>{
    // 120 BPM for 4 s and 60 BPM afterwards. Bar starts are 0, 2, 4, 8 s.
    const marks=timeMarks(1200,12,0,1200)
    assert.deepEqual(marks.map(m=>m.x),Array.from({length:12},(_,i)=>i*100))
    assert.deepEqual([0,2,4,8].map(i=>marks[i].label),['0:00','0:02','0:04','0:08'])
})

test('invalid geometry has no labels and extreme viewports remain bounded',()=>{
    for(const bad of [NaN,Infinity,-Infinity,0,-1]){
        assert.deepEqual(timeMarks(bad,120,0,500),[])
        assert.deepEqual(timeMarks(1000,bad,0,500),[])
        assert.deepEqual(timeMarks(1000,120,0,bad),[])
    }
    assert.deepEqual(timeMarks(1000,120,NaN,500),[])
    assert.deepEqual(timeMarks(Number.MAX_VALUE,120,0,500),[])
    assert.deepEqual(timeMarks(1000,Number.MAX_VALUE,0,500),[])
    const huge=timeMarks(1e12,1e8,1e11,1e11)
    assert.ok(huge.length>0&&huge.length<=2049)
    for(const [i,{x,label}] of huge.entries()){
        assert.ok(Number.isFinite(x)&&!label.includes('NaN'))
        if(i>0)assert.ok(x-huge[i-1].x>=60)
    }
})
