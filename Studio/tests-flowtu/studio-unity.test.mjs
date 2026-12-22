import assert from 'node:assert/strict'
import {test} from 'node:test'
import {installUnity} from '../src/flowtu/StudioUnity.ts'

test('unity reset intercepts Meta/Ctrl before range tracking and preserves ordinary drags',()=>{
    const control=Object.assign(new EventTarget(),{matches:()=>false,closest:()=>null})
    let count=0
    installUnity(control,()=>count++)
    const send=(type,options)=>control.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),{button:0},options))
    assert.equal(send('pointerdown',{}),true)
    assert.equal(send('pointerdown',{button:2,metaKey:true}),true)
    for(const key of ['metaKey','ctrlKey']){
        assert.equal(send('pointerdown',{[key]:true}),false)
        assert.equal(send('mousedown',{[key]:true}),false)
    }
    assert.equal(count,2)
    assert.equal(send('keydown',{key:'0'}),false)
    assert.equal(send('keydown',{key:'0',metaKey:true}),true)
    control.closest=()=>control
    send('pointerdown',{metaKey:true})
    assert.equal(count,3)
})
