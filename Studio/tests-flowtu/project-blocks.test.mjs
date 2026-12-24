import assert from 'node:assert/strict'
import test from 'node:test'
import {blockBytes,blockSync,describeFiles,fitsPlan} from '../src/flowtu/project-blocks.ts'

const entry={id:'demo',name:'demo',requestId:crypto.randomUUID(),owner:'account:7',revision:'base'}
const reply=data=>Response.json({ok:true,data:{saveId:entry.requestId,...data}})

test('unchanged audio is never re-read or posted when the graph changes',async t=>{
    const audio=new Blob([new Uint8Array(blockBytes+1)])
    const files=new Map([['odb/samples/demo/audio.wav',audio],['odb/project.od',new Blob(['first'])]])
    const first=await describeFiles(files)
    assert.equal(first.files[0].blocks.length,2)
    const spy=t.mock.method(crypto.subtle,'digest')
    files.set('odb/project.od',new Blob(['next']))
    const next=await describeFiles(files)
    assert.equal(spy.mock.callCount(),1)
    assert.deepEqual(first.files[0].blocks,next.files[0].blocks)
    const calls=[]
    const sync=blockSync(entry,async (path,options)=>{
        assert.equal(options.headers['X-Project-Account'],'7')
        calls.push(options.method)
        if(path.endsWith('/saves')){
            assert.equal(options.headers['If-Match'],'"base"')
            assert.deepEqual(JSON.parse(options.body).files,next.files)
            return reply({state:'uploading',blockBytes,missing:next.files[1].blocks})
        }
        if(path.includes('/blocks/')){
            assert.equal(await options.body.text(),'next')
            return new Response(null,{status:204})
        }
        if(path.endsWith('/commit'))throw Error('lost response')
        return reply({state:'committed',project:{id:'demo',revision:'next',size:next.size}})
    })
    const progress=[]
    const saved=await sync.save(next,(done,total)=>progress.push([done,total]))
    assert.equal(saved.revision,'next')
    assert.deepEqual(calls,['POST','POST','POST','GET'])
    assert.deepEqual(progress,[[0,4],[4,4]])
})

test('do not retry a conflict or send data outside this snapshot',async()=>{
    for(const status of [412,200]){
        let calls=0
        const sync=blockSync(entry,async()=>{
            calls++
            if(status===412)return Response.json({error:'conflict'},{status})
            return reply({state:'uploading',blockBytes,missing:['a'.repeat(64)]})
        })
        await assert.rejects(sync.save(await describeFiles(new Map()),()=>{}),
            e=>status===412?e.status===412:/Unknown project block/.test(e.message))
        assert.equal(calls,1)
    }
})

test('resume checks the original session and uploads only outstanding data',async()=>{
    const snapshot=await describeFiles(new Map([['odb/project.od',new Blob(['new'])]]))
    assert.ok(fitsPlan(snapshot,'demo'))
    assert.ok(!fitsPlan({...snapshot,size:501*1024*1024},'demo'))
    const calls=[]
    const sync=blockSync(entry,async(path,options)=>{
        calls.push(options.method)
        if(path.endsWith('/commit'))return reply({state:'committed',project:{id:entry.id,revision:'2'}})
        assert.ok(path.endsWith('/'+entry.requestId))
        return reply({state:'uploading',blockBytes,missing:[]})
    })
    assert.equal((await sync.save(snapshot,()=>{},true)).revision,'2')
    assert.deepEqual(calls,['GET','POST'])
})

test('bounded retry keeps the exact plan when the account write lock is busy',async()=>{
    const snapshot=await describeFiles(new Map())
    for(const busy of [1,9]){
        const plans=[]
        const sync=blockSync(entry,async(path,init)=>{
            plans.push(init.body)
            if(plans.length<=busy)return new Response(null,{status:429,headers:{'Retry-After':'0'}})
            return reply({state:'committed',project:{id:entry.id,revision:'next'}})
        })
        if(busy>3)await assert.rejects(sync.save(snapshot,()=>{}),e=>e.status===429)
        else assert.equal((await sync.save(snapshot,()=>{})).revision,'next')
        assert.equal(new Set(plans).size,1)
        assert.equal(plans.length,Math.min(4,busy+1))
    }
})

test('a compressed legacy project follows the advertised incremental limit after expansion',async()=>{
    const snapshot={...await describeFiles(new Map()),size:540005470}
    const limit=2*1024**3
    assert.ok(fitsPlan(snapshot,'cut',limit))
    assert.ok(fitsPlan({...snapshot,size:limit},'cut',limit))
    assert.ok(!fitsPlan({...snapshot,size:limit+1},'cut',limit))
    for(const legacy of [undefined,0,NaN,500*1024**2])assert.ok(!fitsPlan(snapshot,'cut',legacy))
    assert.ok(!fitsPlan({...snapshot,files:[{size:0}]},'cut',limit))
})
