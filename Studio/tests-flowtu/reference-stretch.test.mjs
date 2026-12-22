import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

function createBuffer(numberOfChannels,length,sampleRate) {
    const channels = Array.from({length:numberOfChannels},()=>new Float32Array(length))
    return {numberOfChannels,length,sampleRate,duration:length/sampleRate,getChannelData:i=>channels[i]}
}

test('reference stretch uses a private Signalsmith graph and releases samples on success, error and cancellation', async t => {
    const require = createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    const dir = mkdtempSync(join(tmpdir(),'flowtu-stretch-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const outfile = join(dir,'reference.mjs')
    require('esbuild').buildSync({stdin:{
        resolveDir:fileURLToPath(new URL('..',import.meta.url)),
        contents:`export {Project,OfflineEngineRenderer,GlobalSampleLoaderManager} from '@opendaw/studio-core'
                  export {ProjectSkeleton} from '@opendaw/studio-adapters'
                  export {takeRegion} from './src/flowtu/scoring-model'
                  export {stretchReference} from './src/flowtu/ReferenceStretch'`
    },outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
    Reflect.set(globalThis,'AudioWorkletNode',class {})
    t.after(()=>Reflect.deleteProperty(globalThis,'AudioWorkletNode'))
    const {Project,OfflineEngineRenderer,GlobalSampleLoaderManager,ProjectSkeleton,takeRegion,stretchReference} =
        await import(pathToFileURL(outfile))
    const sampleManager = new GlobalSampleLoaderManager({fetch:async()=>assert.fail('unexpected external sample')})
    const audioContext = {createBuffer,currentTime:0,sampleRate:48000,
        createGain:()=>({gain:{value:1},connect(){},disconnect(){}}),
        createStereoPanner:()=>({pan:{value:0},connect(){},disconnect(){}})}
    const project = Project.fromSkeleton({audioContext,sampleManager},ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    t.after(()=>project.terminate())
    project.editing.modify(()=>{
        project.timelineBox.tempoTrack.enabled.setValue(true)
        project.timelineBox.bpm.setValue(92)
    })
    const service = {project,hasProfile:true,sampleManager,audioContext}
    const original = Buffer.from(project.toArrayBuffer())
    const anchors = [{source:0,target:0},{source:.6,target:.5},{source:1,target:1.1001}]
    const records = t.mock.method(sampleManager,'record')
    const removals = t.mock.method(sampleManager,'remove')
    const closed = t.mock.method(Project.prototype,'terminate')
    const controller = new AbortController()
    let scenario = 'ok'
    // Exercise production graph creation, snapshots and bounce preparation. Replace only the WASM worker boundary.
    t.mock.method(OfflineEngineRenderer,'renderSection',async (copy,_,section,progress,signal,rate)=>{
        assert.notEqual(copy,project)
        assert.equal(copy.tempoMap.ppqnToSeconds(section.end),1.1)
        assert.equal(copy.timelineBox.tempoTrack.enabled.getValue(),false)
        const region = takeRegion(copy,section.key)
        const mode = region.asPlayModeSignalsmith.unwrap()
        assert.equal(mode.transpose,0)
        assert.deepEqual(mode.warpMarkers.asArray().map(m=>[m.position,m.seconds]),[[0,0],[960,Math.fround(.6)],[2112,1]])
        const source = copy.sampleManager.getOrCreate(region.optFile.unwrap().uuid).data.unwrap()
        assert.equal(source.frames[0][3],.5)
        source.frames[0][3] = 0
        if (scenario==='error') throw Error('render failed')
        if (scenario==='abort') controller.abort()
        const numberOfFrames = Math.round(rate * 1.1)
        return {sampleRate:rate,numberOfFrames,frames:[new Float32Array(numberOfFrames).fill(.25),new Float32Array(numberOfFrames).fill(-.25)]}
    })
    const input = createBuffer(2,44100,44100)
    input.getChannelData(0)[3] = .5
    const run = () => stretchReference(service,input,anchors,controller.signal)
    await assert.rejects(stretchReference(service,input,[anchors[0],{source:.1,target:.00001},anchors[2]],controller.signal),/锚点/)
    assert.equal(records.mock.callCount(),0)
    const result = await run()
    assert.equal(result.length,Math.round(1.1001*44100))
    assert.equal(result.getChannelData(0)[0],.25)
    assert.equal(result.getChannelData(1)[0],-.25)
    scenario='error'
    await assert.rejects(run(),/render failed/)
    scenario='abort'
    await assert.rejects(run(),{name:'AbortError'})
    assert.equal(records.mock.callCount(),3)
    assert.equal(closed.mock.callCount(),6)
    assert.deepEqual(removals.mock.calls.map(c=>c.arguments[0]),records.mock.calls.map(c=>c.arguments[0].uuid))
    assert.equal(input.getChannelData(0)[3],.5)
    assert.deepEqual(Buffer.from(project.toArrayBuffer()),original)
})
