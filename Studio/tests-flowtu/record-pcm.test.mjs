import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {runInNewContext} from 'node:vm'

const source=readFileSync(new URL('../public/flowtu-record-v1.js',import.meta.url),'utf8')
const quantum=128
// Each input frame has a distinct, exactly representable value. The two
// channels have opposite signs so a swapped or duplicated channel fails.
const signal=(start,length,channel)=>Float32Array.from({length},(_,i)=>
    (channel===0?1:-1)*((start+i)%32768+1)/32768)

function worklet(channels){
    const messages=[]
    let processor
    const host={
        currentFrame:4096,
        AudioWorkletProcessor:class {
            port={postMessage:(data,transfer)=>messages.push(structuredClone(data,{transfer}))}
        },
        registerProcessor(name,Processor){
            assert.equal(name,'flowtu-record-v1')
            processor=new Processor({processorOptions:{channels}})
        }
    }
    runInNewContext(source,host,{filename:'flowtu-record-v1.js'})
    const send=data=>processor.port.onmessage({data})
    function render(inputs=channels){
        const input=Array.from({length:inputs},(_,c)=>signal(host.currentFrame,quantum,c))
        const output=new Float32Array(quantum)
        const keepAlive=processor.process([input],[[output]])
        assert.ok(output.every(value=>value===0),'microphone leaked into the monitor output')
        host.currentFrame+=quantum
        return keepAlive
    }
    return {messages,send,render,get now(){return host.currentFrame}}
}

test('mono capture excludes pre-roll and punch-out inside a single render quantum',()=>{
    const mic=worklet(1)
    assert.equal(mic.render(),true) // before arming
    const from=mic.now+quantum+19,until=from+72
    mic.send({from,until})
    assert.equal(mic.render(),true) // armed, waiting for punch-in
    assert.deepEqual(mic.messages,[])
    assert.equal(mic.render(),false)
    const [block,done]=mic.messages
    assert.equal(mic.messages.length,2)
    assert.deepEqual(done,{done:true})
    assert.equal(block.frame,0)
    assert.equal(block.used,72)
    assert.equal(block.buffer.length,1)
    assert.deepEqual(block.buffer[0].slice(0,block.used),signal(from,72,0))
    assert.ok(block.buffer[0].subarray(block.used).every(sample=>sample===0))
})

test('stereo capture spans unaligned 8192-frame transfers without gaps, overlap or monitoring',()=>{
    const mic=worklet(2)
    const from=mic.now+87,until=from+2*8192+91
    mic.send({from,until})
    while(mic.now<until){
        const more=mic.now+quantum<until
        assert.equal(mic.render(),more)
    }
    assert.deepEqual(mic.messages.pop(),{done:true})
    assert.deepEqual(mic.messages.map(({frame,used})=>[frame,used]),[[0,8192],[8192,8192],[16384,91]])
    for(const {buffer,frame,used} of mic.messages){
        assert.equal(buffer.length,2)
        for(let c=0;c<2;c++)assert.deepEqual(buffer[c].slice(0,used),signal(from+frame,used,c))
    }
})

test('punch-out on a full transfer boundary sends no empty trailing block',()=>{
    const mic=worklet(1),from=mic.now
    mic.send({from,until:from+8192})
    for(let i=0;i<8192/quantum-1;i++)assert.equal(mic.render(),true)
    assert.equal(mic.render(),false)
    assert.deepEqual(mic.messages,[{frame:0,used:8192,buffer:[signal(from,8192,0)]},{done:true}])
})

test('manual stop flushes the partial take exactly at the current frame',()=>{
    const mic=worklet(1),from=mic.now+33
    mic.send({from,until:from+48000})
    for(let i=0;i<66;i++)assert.equal(mic.render(),true)
    const stopped=mic.now
    mic.send({stop:true})
    assert.equal(mic.render(),false)
    assert.deepEqual(mic.messages.pop(),{done:true})
    assert.equal(mic.messages.length,2)
    const last=mic.messages[1]
    assert.equal(last.frame,8192)
    assert.equal(last.frame+last.used,stopped-from)
    assert.deepEqual(last.buffer[0].slice(0,last.used),signal(from+8192,stopped-from-8192,0))
})

test('manual stop before punch-in emits no audio',()=>{
    const mic=worklet(2)
    mic.send({from:mic.now+48000,until:mic.now+96000})
    assert.equal(mic.render(),true)
    mic.send({stop:true})
    assert.equal(mic.render(),false)
    assert.deepEqual(mic.messages,[{done:true}])
})

test('a stereo request mirrors mono input and keeps missing input frames silent',()=>{
    const mic=worklet(2),from=mic.now
    mic.send({from,until:from+3*quantum})
    assert.equal(mic.render(1),true)
    assert.equal(mic.render(0),true)
    assert.equal(mic.render(1),false)
    const expected=new Float32Array(3*quantum)
    expected.set(signal(from,quantum,0))
    expected.set(signal(from+2*quantum,quantum,0),2*quantum)
    const [block,done]=mic.messages
    assert.deepEqual(done,{done:true})
    assert.equal(block.used,expected.length)
    assert.equal(block.buffer.length,2)
    for(const channel of block.buffer)assert.deepEqual(channel.slice(0,block.used),expected)
})
