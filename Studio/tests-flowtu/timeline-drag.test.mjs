import test from 'node:test'
import assert from 'node:assert/strict'
import {waveDrag,transferStart,trackDrop,movedSpan} from '../src/flowtu/TimelineDrag.ts'

test('Smart waveform gestures separate clicks, horizontal ranges and vertical transfers',()=>{
    assert.equal(waveDrag(1,-2),undefined)
    assert.equal(waveDrag(-3,6),undefined)
    assert.equal(waveDrag(-5,2),'range')
    assert.equal(waveDrag(27,27),'range')
    assert.equal(waveDrag(-6,7),'move')
    assert.equal(waveDrag(23,-76),'move')
})
test('Moving to another lane keeps off-grid starts through hand jitter',()=>{
    assert.equal(transferStart(1973,1920,-4,true),1973)
    assert.equal(transferStart(1973,1920,-4,false),1920)
    assert.equal(transferStart(1973,1920,-10,true),1920)
    assert.equal(transferStart(1973,-37,-35,true),0)
})
test('Dropping on an adjacent header moves a whole row and the current row is a no-op',()=>{
    assert.equal(trackDrop(0,1),'after')
    assert.equal(trackDrop(2,1),'before')
    assert.equal(trackDrop(2,2),undefined)
    assert.equal(trackDrop(-1,4),undefined)
    assert.equal(trackDrop(2,-1),undefined)
})
test('A selected phrase follows its recording across tracks and is clamped to the new span',()=>{
    const before={start:2,end:10},after={start:9,end:17}
    assert.deepEqual(movedSpan(before,after,{start:3,end:4.5}),{start:10,end:11.5})
    assert.deepEqual(movedSpan(before,after,{start:2,end:10.00001}),{start:9,end:17})
    assert.equal(movedSpan(before,after,{start:0,end:7}),undefined)
    assert.equal(movedSpan(before,after,{start:8,end:8}),undefined)
})
