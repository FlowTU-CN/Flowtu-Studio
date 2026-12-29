import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

const require=createRequire(import.meta.url)
const chromium=(()=>{try{return require('playwright').chromium}catch{try{return createRequire(process.execPath)('playwright').chromium}catch{return null}}})()
const executablePath=[process.env.CHROME_BIN,chromium?.executablePath(),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&existsSync(p))

test('Timeline clicks clear work areas while drags, clip tools and explicit presets remain usable',{
    skip:!chromium||!executablePath?'Requires Playwright and Chromium':false,timeout:30000
},async t=>{
    const outputs=buildSync({
        entryPoints:[fileURLToPath(new URL('./timeline-selection.fixture.ts',import.meta.url))],
        bundle:true,write:false,outfile:'timeline.js',target:'esnext',define:{'import.meta.env':'{}'},
        loader:{'.sass':'empty','.scss':'empty','.svg':'text'},logLevel:'silent'
    }).outputFiles
    const browser=await chromium.launch({executablePath,args:['--disable-background-networking','--mute-audio']})
    t.after(()=>browser.close())
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1280,height:720},serviceWorkers:'block'})
    page.setDefaultTimeout(4000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    // The isolated page supplies a local storage origin. Nothing leaves the test.
    const url='https://timeline.invalid/'
    await page.route('**/*',route=>route.request().url()===url?route.fulfill({
        body:'<!doctype html><div class="ft-simple"></div>',contentType:'text/html'
    }):route.abort())
    await page.goto(url)
    await page.context().setOffline(true)
    await page.addStyleTag({content:outputs.find(o=>o.path.endsWith('.css')).text+
        ' .ft-simple{display:block!important;width:1280px;height:720px}'})
    await page.addScriptTag({content:outputs.find(o=>o.path.endsWith('.js')).text})
    const state=()=>page.evaluate(()=>window.state())
    await page.waitForSelector('.ft-st-empty')
    const assertClear=async label=>{
        const s=await state()
        assert.equal(s.explicit,false,label);assert.equal(s.any,false,label)
        assert.equal(s.selected,0,label)
        assert.equal(s.selection.end,s.selection.start,label)
        assert.equal(s.selection.clipId,undefined,label)
        assert.equal(s.selection.placement,undefined,label)
        assert.equal(s.band,undefined,label)
        assert.equal(s.cap,false,label)
        return s.pos
    }
    const gesture=async (target,from,to,button='left')=>{
        const bounds=await page.locator('.ft-st-'+target).boundingBox()
        const x=pos=>Math.round(bounds.x+bounds.width*pos)
        const y=Math.round(bounds.y+bounds.height*.55)
        await page.mouse.move(x(from),y)
        await page.mouse.down({button})
        if(to!==undefined)await page.mouse.move(x(to),y,{steps:5})
        await page.mouse.up({button})
    }
    const drag=async (target,from,to,kind)=>{
        await gesture(target,from,to)
        const s=await state()
        assert.ok(s.explicit && s.any && s.cap && s.selection.end>s.selection.start)
        assert.equal(s.band,kind)
    }
    assert.equal(await assertClear('empty project'),0)
    const menu=page.locator('.ft-st-popover')
    await page.locator('.ft-st-meter .ft-st-guide-label').click()
    await menu.locator('input').fill('3/4')
    await menu.getByText('隐藏拍号轨').click()
    assert.equal(await page.locator('.ft-st-meter').count(),0)
    await page.locator('.ft-st-globals').click()
    await menu.getByText('显示拍号轨').click()
    assert.equal(await page.locator('.ft-st-meter-reading').innerText(),'4/4')
    await gesture('empty',.3)
    const first=await assertClear('first click')
    assert.ok(first>0)
    await drag('empty',.35,.65,'footer')
    await gesture('axis',.2)
    assert.ok(await assertClear('ruler clears footer')<first)
    await page.evaluate(()=>window.insert())
    await page.waitForSelector('.ft-st-lane')
    await gesture('clip',.3)
    const focus=await state()
    assert.equal(focus.selected,1)
    assert.ok(focus.selection.clipId && !focus.explicit && !focus.cap && !focus.band)
    assert.equal(focus.selection.end-focus.selection.start,6)
    await gesture('lane',.6)
    assert.ok(await assertClear('lane clears clip')>first)
    await drag('clip',.25,.65,'edit')
    await gesture('empty',.8)
    await assertClear('footer clears clip range')
    await drag('axis',.35,.12,'global')
    // A control on the track header must not consume the selection.
    await page.locator('.ft-st-switch[aria-label$=" · Mute"]').click()
    assert.equal((await state()).band,'global')
    await gesture('lane',.7)
    await assertClear('lane clears global range')
    await drag('lane',.6,.82,'insert')
    await page.evaluate(()=>window.record(true))
    await gesture('axis',.65)
    assert.equal((await state()).band,'insert','punch recording keeps its locators')
    await page.evaluate(()=>window.record(false))
    await gesture('axis',.65)
    await assertClear('ruler clears lane range')
    await gesture('lane',.65,undefined,'right')
    await assertClear('opening the blank menu')
    await page.locator('.ft-st-popover button').first().click()
    assert.equal((await state()).band,'insert')
    await page.evaluate(()=>window.snap())
    await gesture('lane',.61,.63)
    await assertClear('zero width snapped drag')
    await gesture('clip',.4)
    await gesture('clip',.4)
    assert.equal((await state()).action,'edit-notes')
    assert.equal((await state()).explicit,false)
    await gesture('axis',.7)
    await assertClear('ruler clears clip focus')
    assert.deepEqual(errors,[])
})
