// NODE_PATH=<Playwright modules> node scripts/verify-airwindows-ui.mjs http://127.0.0.1:4263
// Only a disposable browser context and local GETs. No microphone or remote API.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const {chromium} = createRequire(import.meta.url)('playwright')
const url = new URL('/create?example=mix&lang=en',process.argv[2])
assert.equal(url.hostname,'127.0.0.1')
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome', args:['--mute-audio']})
try {
    for (const [modifier,os] of [['Meta','Macintosh; Intel Mac OS X 10_15_7'],['Control','Windows NT 10.0; Win64; x64']]) {
        const page = await browser.newPage({
            viewport:{width:1390,height:950}, serviceWorkers:'block',
            userAgent:'Mozilla/5.0 ('+os+') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
        })
        page.setDefaultTimeout(12000)
        const errors = []
        page.on('pageerror',error=>errors.push(error.message))
        await page.route('**/*',route=>{
            const req = route.request()
            return req.method() === 'GET' && new URL(req.url()).origin === url.origin
                ? route.continue() : route.abort()
        })
        try {
            await page.goto(url.href,{waitUntil:'domcontentloaded'})
            await page.locator('.ft-st-fx').first().click()
            const menu = page.locator('.mm-inserts .mm-add')
            const rack = page.locator('.mm-inserts .mm-chain')
            const card = id=>rack.locator('.mm-insert:has([data-air-id="'+id+'"])')
            const param = (id,key)=>card(id).locator('[data-air-param="'+key+'"]')
            const read = async dial=>Number(await dial.getAttribute('aria-valuenow'))
            const drag = async (node,dy,fine=false)=>{
                await node.scrollIntoViewIfNeeded()
                const rect = await node.boundingBox()
                const x = rect.x+rect.width/2, y = rect.y+rect.height/2
                if (fine) await page.keyboard.down('Shift')
                await page.mouse.move(x,y)
                await page.mouse.down()
                await page.mouse.move(x,y+dy,{steps:8})
                await page.mouse.up()
                if (fine) await page.keyboard.up('Shift')
                await page.waitForTimeout(370)
            }
            for (const [id,count] of [['debess',8],['totape6',6],['cliponly2',3]]) {
                await menu.selectOption(id)
                await card(id).waitFor()
                assert.equal(await card(id).locator('[data-air-param]').count(),count)
                assert.equal(await card(id).locator('.mm-slot').count(),2)
                assert.equal(await read(param(id,'input')),0)
                assert.equal(await read(param(id,'output')),0)
                assert.equal(await read(param(id,'mix')),100)
            }
            const power = card('totape6').locator('.mm-power')
            await power.click()
            await card('totape6').locator('.mm-power[aria-pressed=false]').waitFor()
            await power.click()
            await card('totape6').locator('.mm-power[aria-pressed=true]').waitFor()
            const depth = param('debess','depth')
            assert.equal(await read(depth),50)
            await drag(depth.locator('label'),-30)
            const coarse = await read(depth)
            assert.ok(coarse>50)
            await page.keyboard.press(modifier+'+z')
            assert.equal(await read(depth),50)
            await drag(depth.locator('[data-ft-knob]'),-30,true)
            const fine = await read(depth)
            assert.ok(fine>50 && fine<coarse)
            await depth.click({modifiers:[modifier]})
            assert.equal(await read(depth),50)
            const sense = param('debess','sense')
            await sense.click()
            assert.equal(await sense.getAttribute('aria-pressed'),'true')
            await sense.click({modifiers:[modifier]})
            assert.equal(await sense.getAttribute('aria-pressed'),'false')
            const input = param('totape6','input')
            const set = async (dial,value)=>{
                await dial.locator('label').dblclick()
                const editor = page.locator('input[type=text]:focus')
                await editor.fill(String(value))
                await editor.press('Enter')
                assert.equal(await read(dial),value)
            }
            await set(input,-3.2)
            // Enter commits the numeric editor, without activating the last focused button.
            assert.equal(await sense.getAttribute('aria-pressed'),'false')
            const choose = slot=>card('totape6').locator('.mm-slot[data-slot="'+slot+'"]').click()
            await choose('B')
            await set(input,4.2)
            await choose('A')
            assert.equal(await read(input),-3.2)
            await choose('B')
            assert.equal(await read(input),4.2)
            await set(param('totape6','headBump'),67.5)
            const out = param('cliponly2','output')
            await out.press('ArrowDown')
            assert.equal(await read(out),-1)
            await out.press('Shift+ArrowUp')
            assert.equal(await read(out),-.9)
            console.log(modifier,{coarse,fine,parameters:17,slots:'A/B'})
            if (modifier === 'Meta') {
                const play = page.locator('.fs-transport [data-do=play]')
                await play.click()
                await page.locator('.fs-toast').waitFor({state:'hidden'})
                const peak = card('cliponly2').locator('.aw-peak button')
                await peak.filter({hasText:/[0-9] dBFS/}).waitFor()
                console.log('Night Ferry · ClipOnly2 output',await peak.textContent())
                const locale = page.locator('.wb-locale-rail select')
                for (const [id,caption] of Object.entries({'zh-CN':'深度',ja:'深さ',ko:'깊이',es:'Profundidad',pt:'Profundidade',en:'Depth'})) {
                    await locale.selectOption(id)
                    assert.equal(await depth.getAttribute('aria-label'),caption)
                    assert.equal(await read(input),4.2)
                    const overflow = await rack.locator('[data-air-param] > span').evaluateAll(nodes=>
                        nodes.filter(n=>n.scrollWidth>n.parentElement.clientWidth+1).map(n=>n.innerText))
                    assert.deepEqual(overflow,[],id)
                    if (process.env.FX_CAPTURE && ['zh-CN','en'].includes(id))
                        await page.locator('.mm-panel.mm-inserts').screenshot({path:process.env.FX_CAPTURE+'-'+id+'.png'})
                }
                console.log('Six languages OK')
                await play.click()
                const loaded = page.waitForEvent('popup')
                await card('totape6').locator('.ft-device-popout').click()
                const popup = await loaded
                const dial = popup.locator('[data-air-id=totape6] [data-air-param=input]')
                await dial.waitFor()
                assert.equal(await read(dial),4.2)
                await dial.press('ArrowRight')
                assert.equal(await read(input),5.2)
                await popup.close()
                await card('totape6').locator('.mm-move').first().click()
                await rack.locator('.mm-insert:first-child [data-air-id=totape6]').waitFor()
                assert.equal(await read(input),5.2)
                await card('totape6').locator('.mm-remove').click()
                await input.waitFor({state:'detached'})
                await page.keyboard.press(modifier+'+z')
                await input.waitFor()
                assert.equal(await read(input),5.2)
                console.log('Popout, reorder, remove and undo OK')
            }
            assert.deepEqual(errors,[])
        } finally {
            if (errors.length) console.error(errors)
            await page.close()
        }
    }
} finally {
    await browser.close()
}
