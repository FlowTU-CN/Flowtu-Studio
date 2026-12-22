// Run with Playwright on NODE_PATH against an isolated local Studio preview:
// node scripts/verify-effect-knobs.mjs http://127.0.0.1:4256
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'

const {chromium} = createRequire(import.meta.url)('playwright')
const url = new URL('/create?example=mix&lang=en', process.argv[2])
assert.equal(url.hostname, '127.0.0.1')
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome', args:['--mute-audio']})
try {
    for (const [modifier, os] of [['Meta','Macintosh; Intel Mac OS X 10_15_7'], ['Control','Windows NT 10.0; Win64; x64']]) {
        const page = await browser.newPage({
            viewport:{width:1280, height:950}, serviceWorkers:'block',
            userAgent:`Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36`
        })
        await page.route('**/*', route => {
            const req = route.request()
            return req.method() === 'GET' && new URL(req.url()).origin === url.origin
                ? route.continue() : route.abort()
        })
        await page.goto(url.href, {waitUntil:'domcontentloaded'})
        await page.locator('.ft-st-fx').first().click()
        const menu = page.locator('.mm-inserts .mm-fx-tools .mm-add')
        const insert = async label => {
            const count = await page.locator('.mm-insert').count()
            await menu.selectOption({label})
            const card = page.locator('.mm-insert').nth(count)
            await card.waitFor()
            return card
        }
        const drag = async (el, dy, fine = false) => {
            await el.scrollIntoViewIfNeeded()
            const box = await el.boundingBox()
            const x = box.x + box.width / 2, y = box.y + box.height / 2
            if (fine) await page.keyboard.down('Shift')
            await page.mouse.move(x, y)
            await page.mouse.down()
            await page.mouse.move(x, y + dy, {steps:8})
            await page.mouse.up()
            if (fine) await page.keyboard.up('Shift')
            // Separate two pointer sequences so the second doesn't request text entry.
            await page.waitForTimeout(370)
        }
        const eq = await insert('Parametric EQ')
        assert.equal(await eq.locator('[data-ft-knob]').count(), 19)
        const dial = eq.locator('[data-ft-dial="gain"]').nth(2)
        const handle = eq.locator('.ft-eq-handles button').nth(3)
        const read = async () => parseFloat(await dial.textContent())
        const label = dial.locator('label')
        const knob = dial.locator('[data-ft-knob]')
        const original = await read()
        const enabled = await handle.getAttribute('data-enabled')
        await drag(label, -30)
        const coarse = await read()
        assert.ok(coarse > original)
        assert.equal(await handle.getAttribute('data-enabled'), 'true')
        await page.keyboard.press(modifier + '+z')
        assert.equal(await read(), original)
        assert.equal(await handle.getAttribute('data-enabled'), enabled)
        await drag(knob, -30, true)
        const fine = await read()
        assert.ok(fine > original && fine < coarse)
        await dial.click({modifiers:[modifier], position:{x:10,y:8}})
        assert.equal(await read(), original)
        await dial.dblclick()
        const input = page.locator('input[type="text"]:focus')
        await input.fill('-3.2')
        await input.press('Enter')
        assert.equal(await read(), -3.2)
        await handle.click({modifiers:[modifier]})
        assert.equal(await read(), original)
        console.log(modifier, 'EQ', {original, coarse, fine})
        if (modifier === 'Meta') {
            for (const name of ['Compressor', 'Gate', 'Delay', 'Free Reverb']) {
                const card = await insert(name)
                const controls = card.locator('[data-ft-parameter]:has([data-ft-knob]):has(label)')
                const first = controls.first()
                const target = first.locator('label')
                const before = await target.textContent()
                await drag(target, -25)
                if (before === await target.textContent()) await drag(first.locator('[data-ft-knob]'), 25)
                assert.notEqual(await target.textContent(), before, name)
                await page.keyboard.press(modifier + '+z')
                assert.equal(await target.textContent(), before, name)
                console.log(name, await controls.count(), 'dials')
            }
        }
        await page.close()
    }
} finally {
    await browser.close()
}
