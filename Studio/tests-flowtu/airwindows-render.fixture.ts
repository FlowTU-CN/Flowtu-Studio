import assert from 'node:assert/strict'
import {Option} from '@opendaw/lib-std'
import {OfflineEngineRenderer, type Project} from '@opendaw/studio-core'
import {airwindowsControls,insertAirwindows, airwindowsId} from '../src/flowtu/Airwindows'
import {audioInserts,compareInsert,supportsComparison} from '../src/flowtu/effect-chain'

export async function checkAirwindows(session:Project) {
    async function render(p:Project) {
        const renderer=await OfflineEngineRenderer.create(p,Option.None,48000,AbortSignal.timeout(10000))
        try{
            await renderer.waitForLoading()
            await renderer.play()
            const [f] = await renderer.step(12000)
            return Math.sqrt(f.reduce((s,x)=>s+x*x,0)/f.length)
        } finally { renderer.terminate() }
    }
    const base = await render(session)
    assert.ok(base>.01)
    const unit = session.primaryAudioUnitBoxAdapter
    for (const id of ['cliponly2','totape6','debess'] as const) {
        session.editing.modify(()=>{
            const box=insertAirwindows(session,unit,id)
            airwindowsControls(box).find(c=>c.key==='output')!.value.setValue(.25)
        },true)
        const fx=audioInserts(unit).find(a=>airwindowsId(a.box)===id)!
        assert.ok(fx && supportsComparison(fx))
        const wet = await render(session)
        console.log(id,base,wet)
        assert.ok(wet>base*.05 && wet<base*.9,id+' should process audio at -6dB')
        session.editing.modify(()=>{
            compareInsert(fx,'B')
            airwindowsControls(fx.box).find(c=>c.key==='output')!.value.setValue(.5)
        },true)
        const boosted = await render(session)
        assert.ok(boosted>wet*1.8 && boosted<wet*2.2)
        session.editing.modify(()=>compareInsert(fx,'A'),true)
        const copy=session.copy()
        assert.ok(Math.abs((await render(copy))-wet)<.0001)
        copy.terminate()
        session.editing.modify(()=>fx.enabledField.setValue(false),true)
        assert.ok(Math.abs((await render(session))-base)<.0001)
    }
}
