import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createStudioClock} from '../src/flowtu/StudioClock.ts'
import {formatTimelineTime,frameToSeconds,getFrameRate} from '../src/flowtu/time-format.ts'

function fixture(){
    const writes={whole:0,tail:0}
    let whole='',tail=''
    const update=createStudioClock({
        ownerDocument:{
            createTextNode:()=>({get data(){return whole},set data(value){whole=value;writes.whole++}}),
            createElement:()=>({get textContent(){return tail},set textContent(value){tail=value;writes.tail++}})
        },
        setAttribute(name,value){assert.deepEqual([name,value],['aria-live','off'])},
        replaceChildren(){}
    })
    return {
        writes,
        show(seconds,playing=true,display='time',fps='25'){
            update(seconds,playing,{display,fps})
            return whole+tail
        }
    }
}

test('Toolbar updates only tenths during playback and restores millisecond precision on pause',()=>{
    const {show,writes}=fixture()
    for(let i=0;i<120;i++)show(i/120)
    assert.deepEqual(writes,{whole:1,tail:10})
    assert.equal(show(145.937),'02:25.9')
    assert.equal(show(145.937,false),'02:25.937')
    assert.equal(show(145.938,false),'02:25.938')
    assert.equal(show(145.938,true),'02:25.9')
    assert.equal(show(1.234),'00:01.2')
    assert.equal(show(0,false),'00:00.000')
})

test('Clock carries at exact boundaries, supports long sessions and follows seeks immediately',()=>{
    const {show}=fixture()
    assert.equal(show(59.9999),'00:59.9')
    assert.equal(show(60),'01:00.0')
    assert.equal(show(59.9999,false),'01:00.000')
    assert.equal(show(3599.9999),'59:59.9')
    assert.equal(show(3600),'01:00:00.0')
    assert.equal(show(3599.9999,false),'01:00:00.000')
    assert.equal(show(360000.7),'100:00:00.7')
    assert.equal(show(.3-Number.EPSILON),'00:00.3')
    for(const value of [-.01,NaN,Infinity])assert.equal(show(value),'00:00.0')
})

test('Both frame modes retain full project precision, including mid-playback settings changes',()=>{
    const {show}=fixture()
    for(const fps of ['23.976','25','29.97','60','120']){
        const rate=getFrameRate(fps)
        for(const frame of [0,1,2,rate.nominal-1,100000]){
            const seconds=frameToSeconds(frame,rate)
            const decimal=show(seconds)
            for(const mode of ['timecode','frames']){
                for(const playing of [true,false])assert.equal(show(seconds,playing,mode,fps),formatTimelineTime(seconds,mode,rate))
            }
            assert.equal(show(seconds),decimal)
        }
    }
})
