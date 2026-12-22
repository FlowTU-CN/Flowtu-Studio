import test from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
const {outputFiles}=buildSync({stdin:{contents:"export * from './src/flowtu/picture-bounds';export {getFrameRate} from './src/flowtu/time-format'",resolveDir:process.cwd()},bundle:true,format:'esm',write:false})
const {scoringSpan,stepPicture,getFrameRate}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const clip={offset:2,duration:4}
test('scoring targets a selection, never expands an invalid selection into a full film',()=>{
    const s={start:2.2,end:4.3,trackId:'v'}
    assert.deepEqual(scoringSpan(clip,s),s)
    assert.equal(scoringSpan(clip,{start:0,end:3}),undefined)
    assert.equal(scoringSpan(clip,{start:4,end:9}),undefined)
    assert.deepEqual(scoringSpan(clip,{start:3,end:3}),{start:2,end:6})
    assert.deepEqual(scoringSpan({...clip,offset:-1},{start:0,end:0}),{start:0,end:3})
})
test('stepping follows video source frame rate and clamps at the last frame',()=>{
    assert.equal(stepPicture(clip,0,getFrameRate('25'),-1),2)
    assert.equal(stepPicture(clip,2.041,getFrameRate('25'),-1),2)
    assert.equal(stepPicture(clip,5.96,getFrameRate('25'),1),5.96)
    assert.equal(stepPicture(clip,2,getFrameRate('23.976'),1),2+1001/24000)
})
