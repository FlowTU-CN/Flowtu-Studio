import test from 'node:test'
import assert from 'node:assert/strict'
import {murekaInput, murekaIssue, murekaMode, murekaWindow} from '../src/flowtu/mureka-workbench.ts'

const area={start:55,end:75}
const file={mimeType:'audio/wav',data:'selected-reference'}
const form={instrumental:false,whole:true,instrument:'Guitar',lyrics:'  lines  ',text:'write a song'}
const opts={sourceDuration:20,tail:true,whole:false}

test('Melody is a separate Mureka operation, and manual lyrics exclude style instructions',()=>{
    assert.equal(murekaMode('arrange')[0],'melody')
    assert.equal(murekaMode('edit')[0],'arrange')
    assert.equal(murekaMode('swap'),undefined)
    const body=murekaInput('arrange',form,file,false,'100 bpm')
    assert.deepEqual(body,{provider:'Mureka',kind:'melody',lyrics:'lines',prompt:'',reference:file,hifi:false})
    const auto=murekaInput('arrange',{...form,lyrics:' '},file,false,'100 bpm')
    assert.equal(auto.prompt,form.text)
    assert.equal(auto.lyrics,'')
    assert.throws(()=>murekaInput('separate',form,file,false,''))
})
test('Audio duration is validated before starting paid operations',()=>{
    for(const seconds of [undefined,4.5,61])assert.ok(murekaIssue('arrange',seconds))
    for(const seconds of [5,10,60])assert.equal(murekaIssue('arrange',seconds),undefined)
    for(const [kind,min] of [['extend',3],['edit',10],['inspire',30],['replace',3]]){
        assert.ok(murekaIssue(kind,min-.5))
        assert.equal(murekaIssue(kind,min),undefined)
    }
    for(const kind of ['stem','song-gen'])assert.equal(murekaIssue(kind),undefined)
})
test('Tail removes the returned reference once and anchors at the selected end, not project zero',()=>{
    const tail=murekaWindow('extend',173.574,area,opts)
    assert.equal(tail.start,75)
    assert.equal(tail.offset,20)
    assert.ok(Math.abs(tail.target-153.574)<1e-6)
    assert.deepEqual(murekaWindow('extend',173.574,area,{...opts,tail:false}),{start:55,offset:20,target:20,trim:true})
    assert.throws(()=>murekaWindow('extend',20,area,opts),/未覆盖/)
})
test('Full melody, short audition, punch-in and detached playhead honor distinct target lengths',()=>{
    assert.deepEqual(murekaWindow('arrange',86.77,area,{...opts,whole:true}),{start:55,offset:0,target:86.77,trim:false})
    assert.equal(murekaWindow('arrange',86.77,area,opts).target,20)
    assert.equal(murekaWindow('stem',4.3,area,opts).target,4.3)
    assert.deepEqual(murekaWindow('replace',55,area,{...opts,editStart:6,editDuration:4}),{start:55,offset:6,target:4,trim:true})
    assert.deepEqual(murekaWindow('extend',25,{start:7,end:7},opts),{start:7,offset:20,target:5,trim:true})
})
test('Single tracks send musical context while instrumental requests never send residual lyrics',()=>{
    const stem=murekaInput('stem',form,file,true,'100 BPM · Em')
    assert.equal(stem.instrument,'Guitar')
    assert.match(stem.prompt,/100 BPM · Em/)
    assert.equal(stem.lyrics,'')
    const instrumental=murekaInput('song-gen',{...form,instrumental:true},undefined,false,'')
    assert.equal(instrumental.instrumental,true)
    assert.equal(instrumental.lyrics,'')
    assert.equal(instrumental.reference,undefined)
})
