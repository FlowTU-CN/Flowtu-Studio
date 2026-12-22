import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {transformSync} from 'esbuild'

test('read the initial invite once, then handle same-document invites without leaking fragments',()=>{
    const src=readFileSync(new URL('../src/flowtu/room-link.ts',import.meta.url),'utf8')
    const location={pathname:'/create',search:'?lang=zh',hash:'#join='+'a'.repeat(43)}
    const paths=[]
    const history={state:{},replaceState(state,title,path){paths.push(path);location.hash=''}}
    const module={exports:{}}
    runInNewContext(transformSync(src,{loader:'ts',format:'cjs'}).code,{module,location,history,window:{addEventListener(){}}})
    const read=module.exports.consumeRoomLink
    assert.equal(read(),'a'.repeat(43))
    assert.equal(read(),undefined)
    location.hash='#other'
    assert.equal(read(),undefined)
    assert.equal(location.hash,'#other')
    location.hash='#join='+'b'.repeat(43)
    assert.equal(read(),'b'.repeat(43))
    assert.equal(read(),undefined)
    assert.deepEqual(paths,['/create?lang=zh','/create?lang=zh'])
})
