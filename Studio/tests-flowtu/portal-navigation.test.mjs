import test from 'node:test'
import assert from 'node:assert/strict'
import {portalTarget,returnToPortal} from '../src/flowtu/portal-navigation.ts'

function setup(revision){
    const calls=[]
    const state={working:false,blocked:false,readOnly:false,recording:false}
    const options={
        state:()=>state,
        saving:()=>undefined,
        revisionAtRisk:()=>revision,
        saveDraft:async()=>{calls.push('save');revision=undefined},
        ask:async prompt=>{calls.push(prompt);return 'continue'},
        navigate:unsaved=>calls.push(unsaved?'leave-unsaved':'leave')
    }
    function join(role){
        state.readOnly=role==='viewer'
        state.room={session:{},role,leave:async()=>{calls.push('exit');state.room=undefined}}
    }
    return {calls,state,options,join,run:()=>returnToPortal(options),edit:value=>{revision=value}}
}

test('production always targets the same-origin portal, local development requires a distinct configured site',()=>{
    const local='http://127.0.0.1:4173'
    assert.equal(portalTarget('https://test0629.flowtu.cn',false,'https://unused.example/'),'https://test0629.flowtu.cn/')
    assert.equal(portalTarget(local,true,'http://127.0.0.1:3000/home'),'http://127.0.0.1:3000/home')
    for(const value of [undefined,'/','bad',local+'/create','file:///tmp','javascript:alert(1)','http://a:b@localhost/'])
        assert.equal(portalTarget(local,true,value),undefined)
})

test('a clean project leaves immediately and a pending manual save completes before checking drafts',async()=>{
    const fresh=setup()
    await fresh.run()
    assert.deepEqual(fresh.calls,['leave'])
    const pending=setup('edit')
    let complete
    const wait=new Promise(resolve=>{complete=resolve})
    pending.options.saving=()=>wait
    const done=pending.run()
    assert.deepEqual(pending.calls,[])
    pending.edit(undefined)
    pending.options.saving=()=>undefined
    complete()
    await done
    assert.deepEqual(pending.calls,['leave'])
})

test('recording, file operations and edits made while saving prevent stale navigation',async()=>{
    for(const key of ['recording','blocked']){
        const f=setup('a')
        f.state[key]=true
        await assert.rejects(f.run(),key==='recording'?/录音/:/等待/)
        assert.deepEqual(f.calls,[])
    }
    const f=setup('a')
    f.options.saveDraft=async()=>f.edit('b')
    await assert.rejects(f.run(),/工程已变化/)
    assert.deepEqual(f.calls,[])
})

test('generation and export warnings precede any save or session change',async()=>{
    for(const answer of ['cancel','continue']){
        const f=setup('edit')
        f.state.working=true
        f.options.ask=async prompt=>{f.calls.push(prompt);return answer}
        await f.run()
        assert.deepEqual(f.calls,answer==='cancel'?['tasks']:['tasks','save','leave'])
    }
})

test('failed saves allow retry, cancel or explicit discard without ending a room on cancel',async()=>{
    for(const answer of ['cancel','discard','retry']){
        const f=setup('edit')
        f.join('owner')
        const save=f.options.saveDraft
        f.options.saveDraft=async()=>{f.calls.push('failed write');f.options.saveDraft=save}
        f.options.ask=async prompt=>{f.calls.push(prompt);return prompt==='failed'?answer:'continue'}
        await f.run()
        assert.deepEqual(f.calls,['owner','failed write','failed',...(
            answer==='retry'?['save','exit','leave']:answer==='discard'?['exit','leave-unsaved']:[])])
    }
})

test('confirm the correct collaboration role, keep viewer projects out of local drafts and stop on sync errors',async()=>{
    for(const role of ['owner','editor','viewer']){
        const f=setup('edit')
        f.join(role)
        await f.run()
        assert.deepEqual(f.calls,role==='viewer'?['member','exit','leave-unsaved']:
            [role==='owner'?'owner':'member','save','exit','leave'])
    }
    const f=setup('edit')
    f.join('owner')
    f.state.room.leave=async()=>{throw Error('sync failed')}
    await assert.rejects(f.run(),/sync failed/)
    assert.deepEqual(f.calls,['owner','save'])
})

test('declining to exit, switching rooms or starting a recording during a prompt cancels the return',async()=>{
    for(const change of ['cancel','room','recording']){
        const f=setup('edit')
        f.join('editor')
        f.options.ask=async()=>{
            if(change==='cancel')return 'cancel'
            if(change==='room')f.join('owner')
            else f.state.recording=true
            return 'continue'
        }
        if(change==='cancel')await f.run()
        else await assert.rejects(f.run(),change==='room'?/协作状态/:/录音/)
        assert.deepEqual(f.calls,[])
    }
})
