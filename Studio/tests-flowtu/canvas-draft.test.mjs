import {test} from 'node:test'
import assert from 'node:assert/strict'
import {canvasSource,draftField} from '../src/flowtu/canvas-draft.ts'

const rows=['a','b'].map(id=>({id,clips:[{id,start:0,end:5}]}))
const one={lyrics:'First',prompt:'Original'},two={lyrics:'Second'}
const idle={start:0,end:0}
test('single canvas song and matching stems can initialize without changing selection',()=>{
    assert.deepEqual(canvasSource(rows.slice(0,1),idle,()=>one),one)
    assert.deepEqual(canvasSource(rows,idle,()=>({...one})),one)
})
test('only resolve an unambiguous clip or range',()=>{
    const get=c=>c.id==='a'?one:two
    assert.equal(canvasSource(rows,idle,get),undefined)
    assert.equal(canvasSource(rows,{start:1,end:4,trackId:'b'},get),two)
    assert.equal(canvasSource(rows,{...idle,clipId:'a'},get),one)
    assert.equal(canvasSource(rows,{start:6,end:7},get),undefined)
    assert.equal(canvasSource(rows,{...idle,placement:'footer'},get),undefined)
    assert.equal(canvasSource(rows,idle,c=>c.id==='a'?one:undefined),undefined)
})
test('only automatic fields switch songs, no fallback or truncation',()=>{
    const f=draftField()
    assert.equal(f.sync('',one.prompt,20),one.prompt)
    assert.equal(f.sync(one.prompt,two.prompt,20),'')
    assert.equal(f.sync('',one.prompt,2),'')
    assert.equal(f.sync('',one.prompt,20),one.prompt)
    assert.equal(f.sync('edited',two.prompt,20),'edited')
    assert.equal(f.sync('',one.prompt,20),'')
})
test('intentional clearing and manual edits win even if text matches original',()=>{
    const f=draftField()
    f.edit()
    assert.equal(f.sync('',one.lyrics,50),'')
    assert.equal(f.sync(one.lyrics,two.lyrics,50),one.lyrics)
})
