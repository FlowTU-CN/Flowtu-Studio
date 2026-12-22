import {test} from 'node:test'
import assert from 'node:assert/strict'
import {producerSession} from '../src/flowtu/producer-session.mjs'

const stereo=n=>[0,1].map(()=>Float32Array.from({length:9600},(_,i)=>n*Math.sin(i*.054)))
const gain={track:1,control:'gainDb',value:-2}
const plan={action:'apply',steps:[gain],message:'fader',heard:'attack'}
const accept={action:'accept',steps:[]}
const opts={input:{request:'调整选区',goal:'production',channels:[]},tracks:[{id:'1',channels:stereo(.25)}],bpm:100,
    makeLayers:()=>[],check:()=>{},progress:()=>{}}
test('A/B includes rendered layers, one generation even after a correction, independent final hold',async()=>{
    let generations=0
    const phases=[]
    const result=await producerSession({...opts,makeLayers:()=>{
        generations++
        return [{id:'127',role:'Drums',gainDb:-6,channels:stereo(.01)}]
    },decide:r=>{
        phases.push(r.phase)
        if(r.phase==='plan')return {...plan,cloud:{tool:'mureka.layer'}}
        assert.deepEqual(r.available,[])
        assert.match(r.layout,/A original.*B processed.*New part in B/)
        assert.equal(JSON.parse(r.previous).renderedInB[0].source,'mureka.layer')
        return r.phase==='review'?{action:'revise',steps:[{...gain,value:-phases.length}]}:{action:'hold',steps:[]}
    }})
    assert.deepEqual(phases,['plan','review','review','final'])
    assert.equal(generations,1)
    assert.equal(result.render,undefined)
    assert.equal(result.candidate[0].length,9600)
})
test('listening and stale project never start an edit',async()=>{
    let called=0
    const listen={...opts,input:{...opts.input,goal:'listen'},makeLayers:()=>called++}
    await assert.rejects(producerSession({...listen,decide:()=>plan}))
    await producerSession({...listen,decide:()=>({action:'answer'})})
    let valid=true
    await assert.rejects(producerSession({...opts,decide:()=>{valid=false;return plan},check:()=>assert.ok(valid),makeLayers:()=>called++}))
    assert.equal(called,0)
})
test('a model acceptance cannot override hard checks',async()=>{
    for(const loudness of [0,.9,.25]){
        const result=await producerSession({...opts,input:{...opts.input,goal:'console'},previewGlobal:()=>stereo(loudness),decide:r=>r.phase==='plan'?plan:accept})
        assert.equal(result.render,undefined)
        assert.ok(result.problems.length)
    }
})
test('a held console audition is playable only when technical checks passed and never commits',async()=>{
    for(const level of [0,.2]){
        const result=await producerSession({...opts,input:{...opts.input,goal:'console'},previewGlobal:()=>stereo(level),
            decide:r=>r.phase==='plan'?plan:{action:'hold',steps:[]}})
        assert.equal(result.render,undefined)
        assert.equal(!!result.candidate,level>0)
        assert.deepEqual(result.settings,plan.steps)
    }
})
test('console can lighten subjective compression but cannot reassign the fader value',async()=>{
    const comp={track:2,control:'compress',value:.2}
    for(const [step,allowed] of [[{...comp,value:.1},true],[{...gain,value:-1},false],[{...comp,track:3},false]]){
        let n=0
        const result=await producerSession({...opts,input:{...opts.input,goal:'console',request:'贝斯降低 2 dB，鼓轻压缩'},
            previewGlobal:()=>stereo(.2),decide:()=>[ {...plan,steps:[gain,comp]}, {action:'revise',steps:[step]},accept ][n++]})
        assert.equal(!!result.render,allowed)
        if(allowed)assert.deepEqual(result.settings,[gain,step])
    }
})
import {checkConsoleRequest} from '../src/flowtu/producer-controls.mjs'
test('console detects wrong channels, signs, unrequested edits to excluded vocals and incomplete multi-track commands',()=>{
    const text='整个工程，把贝斯降低 2 dB，把吉他声像设成右侧 20%，给鼓组加一点压缩，不动人声。'
    const channels=['Drums','Guitar','Bass','Vocal'].map((role,i)=>({role,id:i+1}))
    const steps=[{track:1,control:'compress',value:.18},{track:2,control:'pan',value:.2},{track:3,control:'gainDb',value:-2}]
    checkConsoleRequest(text,channels,steps)
    for(const bad of [[...steps,gain],[{...steps[0],value:0},...steps.slice(1)],steps.slice(1),steps.slice(0,2),[...steps,{...gain,track:4}],steps.map(s=>({...s,value:-s.value})),steps.map(s=>({...s,track:4-s.track}))])
        assert.throws(()=>checkConsoleRequest(text,channels,bad))
})
import {readFileSync} from 'node:fs'
test('published Night Ferry A/B and DAW share precisely the same 9.60 seconds, with dry boundaries',()=>{
    const wave=file=>readFileSync(new URL('../public/flowtu-simple/night-producer-'+file+'.wav',import.meta.url))
    const [a,b,c]=['before','after','excerpt'].map(wave)
    for(const file of [a,b,c]){
        assert.equal(file.readUInt16LE(22),2)
        assert.equal(file.readUInt16LE(34),16)
        assert.equal(file.readUInt32LE(24),48000)
    }
    const start=44+4*926400,end=start+4*460800
    assert.ok(a.subarray(0,start).equals(b.subarray(0,start)))
    assert.ok(a.subarray(end).equals(b.subarray(end)))
    assert.ok(!a.subarray(start,end).equals(b.subarray(start,end)))
    assert.ok(b.subarray(start,end).equals(c.subarray(44)))
})
import {rememberConsole,recallConsole,checkReference} from '../src/flowtu/producer-controls.mjs'
test('a follow-up resolves the real edited fader, even with a different selection and reordered lanes',()=>{
    const rows=['g','d','b'].map((id,i)=>({id,wire:{track:i+1,volume:i===2?-4.4:-2.4,panning:i===0?.2:0}}))
    const moves=[{...gain,track:3},{track:1,control:'pan',value:.2},{track:2,control:'compress',value:.15}]
    const receipt=rememberConsole(moves,rows)
    const request='刚才降过的那条轨道，整轨再降 1 dB。其他都不动。'
    const target=recallConsole(request,receipt,rows)
    assert.deepEqual(target,{track:3,id:'b',gainDb:-1})
    checkReference(target,[{...gain,track:3,value:-1}])
    for(const move of [[gain],[{...gain,track:3}],[{...gain,track:3,value:-1},gain]])assert.throws(()=>checkReference(target,move))
    assert.equal(recallConsole('只听吉他，别改',receipt,rows),undefined)
    assert.equal(recallConsole('刚才加过压缩的那条，混响加一点',receipt,rows).track,2)
    assert.throws(()=>recallConsole('刚才那条轨道再调低1dB',receipt,rows))
    assert.throws(()=>recallConsole(request,receipt,rows.slice(0,2)))
    assert.throws(()=>recallConsole(request,[],rows))
    rows.reverse().forEach((r,i)=>r.wire.track=i+1)
    assert.equal(recallConsole(request,receipt,rows).track,1)
    rows[0].wire.volume=-2.4
    assert.throws(()=>recallConsole(request,receipt,rows))
})
import {requestsWhole,localOnly} from '../src/flowtu/producer-controls.mjs'
test('mentioning a global change in a prohibition cannot promote a selection to whole-channel control',()=>{
    for(const q of ['只调整当前选区，别动整轨','只改选区，不要改全局','贝斯降 2 dB，不要整轨','Selection only, not the whole track']){
        assert.ok(localOnly(q))
        assert.equal(requestsWhole(q),false)
    }
    assert.equal(requestsWhole('刚才降过的那条轨道，整轨再降 1 dB。其他都不动。'),true)
})
test('absolute compressor amount cannot be replaced with a stylistic guess',()=>{
    const rows=[{role:'Drums',id:2}]
    const correct=[{track:2,control:'compress',value:.12}]
    for(const command of ['鼓组的压缩量只用 0.12。','鼓组压缩量 12%']){
        checkConsoleRequest(command,rows,correct)
        assert.throws(()=>checkConsoleRequest(command,rows,[{...correct[0],value:.18}]))
    }
})
