import test from 'node:test'
import assert from 'node:assert/strict'
import {humBrief,humDurationIssue,humForm,humMelodyGuide} from '../src/flowtu/hum-form.ts'

test('The reprise starts on a bar after the verse and never clips the melody',()=>{
    assert.deepEqual(humForm(10,true,2.5),{duration:55,repeat:42.5})
    for(const bar of [.3,1.65,2,2.5,3.2,12])for(const seconds of [3,4.66,9,19,25,38,47.995]){
        const {duration,repeat}=humForm(seconds,true,bar)
        assert.ok(repeat>=seconds+8-1e-7&&duration>=repeat+seconds)
        assert.ok(Math.abs(repeat/bar-Math.round(repeat/bar))<1e-7)
        assert.ok(duration*32000*2+44<=10*1024**2)
        assert.deepEqual(humForm(seconds,false,bar),{duration:seconds,repeat:0})
    }
    assert.deepEqual(humForm(60,true,2),{duration:60,repeat:0})
    for(const n of [NaN,Infinity,-1,2.999,60.01]){
        assert.ok(humDurationIssue(n))
        assert.throws(()=>humForm(n,true,2),/3.*60/)
    }
})

test('The pitch guide retains timing, harmony, and supplied lyrics',()=>{
    const notes=[57,60,59,57].map((pitch,i)=>({pitch,from:i*.75,until:(i+1)*.75,velocity:.82}))
    const guide=humMelodyGuide(notes,'Meter 4/4. B7 at 0.00s')
    assert.match(guide,/B7 at 0.00s/)
    assert.match(guide,/A3@0.00-0.75 C4@0.75-1.50 B3@1.50-2.25 A3@2.25-3.00/)
    assert.ok(humMelodyGuide(Array(1000).fill(notes[0]),'Meter 4/4').length<=3000)
    const form=humForm(3,true,2)
    const lyrics='[Chorus]\n风从海上来\nAh, lo sé'
    const song=humBrief(form,3,'Folk',lyrics,'English')
    assert.ok(song.endsWith(lyrics)&&!song.includes('English'))
    assert.match(humBrief(form,3,'','','日本語'),/original lyrics.*日本語/)
    assert.throws(()=>humBrief(form,3,'','x'.repeat(12000),'English'),/歌词/)
})
