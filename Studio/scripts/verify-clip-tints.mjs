// With Playwright installed, run against the production preview.
// node scripts/verify-clip-tints.mjs http://127.0.0.1:4268/studio-next/
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'

const {chromium} = createRequire(import.meta.url)('playwright')
const base = new URL(process.argv[2])
assert.equal(base.hostname, '127.0.0.1')
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome', args:['--mute-audio']})
const context = await browser.newContext({viewport:{width:1440,height:960}, serviceWorkers:'block'})
await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== base.origin || route.request().method() !== 'GET') return route.abort()
    if (url.pathname.startsWith('/api/')) return route.fulfill({status:401, json:{}})
    return route.continue()
})
const page = await context.newPage()
page.setDefaultTimeout(12000)
const errors = []
page.on('pageerror', e => errors.push(e.message))
const rows = page.locator('.ft-st-row[data-track-id]')
const clip = row => row.locator('.ft-st-clip')
const blue = '#2872cb', red = '#dc4747', green = '#40b981', purple = '#914eb9'

async function importTone() {
    await page.locator('.fs-empty').waitFor()
    await page.evaluate(() => {
        const rate = 44100, count = 8 * rate, bytes = new ArrayBuffer(44 + 2 * count), view = new DataView(bytes)
        const text = (i, s) => new Uint8Array(bytes).set(new TextEncoder().encode(s), i)
        text(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); text(8, 'WAVEfmt ')
        view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
        view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true)
        view.setUint16(32, 2, true); view.setUint16(34, 16, true)
        text(36, 'data'); view.setUint32(40, 2 * count, true)
        for (let i = 0; i < count; i++) view.setInt16(44 + 2 * i, Math.sin(i * 2 * Math.PI * 220 / rate) * 10000, true)
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([bytes], 'Tint.wav', {type:'audio/wav'}))
        document.querySelector('.fs-empty').dispatchEvent(new DragEvent('drop', {dataTransfer,bubbles:true,cancelable:true}))
    })
    await page.locator('.ft-st-clip').waitFor()
}

async function setColor(row, tint) {
    await row.locator('.ft-st-icon').click()
    const input = page.locator('.st-color-custom input[type=text]')
    await input.fill(tint)
    await input.press('Enter')
    await input.waitFor({state:'hidden'})
    await page.waitForFunction(({id,tint}) => {
        const el = document.querySelector('.ft-st-row[data-track-id="' + id + '"]')
        return el && getComputedStyle(el).getPropertyValue('--tint').trim().toLowerCase() === tint
    }, {id:await row.getAttribute('data-track-id'), tint})
}

async function appearance(node) {
    return node.evaluate(el => {
        const style = getComputedStyle(el)
        return {
            tint:style.getPropertyValue('--tint').trim().toLowerCase(),
            pinned:el.style.getPropertyValue('--tint').trim().toLowerCase(),
            wave:getComputedStyle(el.querySelector('.ft-st-wave')).color,
            title:getComputedStyle(el.querySelector('.ft-st-handle,span')).color,
            fill:style.backgroundImage, border:style.boxShadow
        }
    })
}

async function check(row, tint, pinned) {
    const actual = await appearance(clip(row))
    assert.equal(actual.tint, tint)
    assert.equal(actual.pinned, pinned ? tint : '')
    return actual
}

async function drag(from, to, {copy = false, offset = 0} = {}) {
    const before = await appearance(clip(from))
    const id = await clip(from).getAttribute('data-clip-id')
    const handle = await clip(from).locator('.ft-st-handle').boundingBox()
    const lane = await to.locator('.ft-st-lane').boundingBox()
    const x = handle.x + Math.min(handle.width / 2, 70)
    await page.mouse.move(x, handle.y + handle.height / 2)
    if (copy) await page.keyboard.down('Alt')
    await page.mouse.down()
    await page.mouse.move(x + offset, lane.y + lane.height / 2, {steps:12})
    const preview = await appearance(to.locator('.ft-st-preview.is-moving'))
    assert.equal(preview.tint, before.tint)
    assert.equal(preview.wave, before.wave)
    await page.mouse.up()
    if (copy) await page.keyboard.up('Alt')
    await page.mouse.move(10, 10)
    const moved = copy ? clip(to) : to.locator('.ft-st-clip[data-clip-id="' + id + '"]')
    const after = await appearance(moved)
    assert.equal(after.tint, before.tint)
    assert.equal(after.pinned, before.tint)
    assert.equal(after.wave, before.wave)
    assert.equal(await clip(from).count(), copy ? 1 : 0)
    return moved
}

try {
    await page.goto(new URL('create?lang=zh', base).href)
    await importTone()
    for (let i = 1; i <= 2; i++) {
        await page.locator('.ft-st-add').click()
        await page.locator('[data-do=audio]:visible').click()
        await rows.nth(i).waitFor()
    }
    const ids = await rows.evaluateAll(els => els.map(el => el.dataset.trackId))
    const source = await rows.filter({has:page.locator('.ft-st-clip')}).getAttribute('data-track-id')
    const [a,b,c] = [source,...ids.filter(id => id !== source)].map(id => page.locator('.ft-st-row[data-track-id="' + id + '"]'))
    await setColor(a, blue)
    await setColor(b, red)
    await setColor(c, green)
    await check(a, blue, false)
    await drag(a, b)
    await page.locator('[data-do=undo]:visible').first().click()
    await check(a, blue, false)
    await page.locator('[data-do=redo]:visible').first().click()
    await check(b, blue, true)
    await page.locator('[data-do=undo]:visible').first().click()
    await drag(a, b, {copy:true})
    await setColor(a, purple)
    await check(a, purple, false)
    const copied = await check(b, blue, true)
    await setColor(b, '#f0b328')
    assert.deepEqual(await check(b, blue, true), copied)
    await drag(b, c)
    await check(c, blue, true)

    await page.locator('.wb-project [data-do=project]').click()
    await page.locator('[data-do=save]:visible').click()
    await page.locator('.ft-project-library input').fill('Clip tint test')
    await page.locator('.ft-project-primary').click()
    // The dialog closes before the local archive finishes writing.
    await page.locator('.fs-toast').filter({hasText:/工程已保存至本机|Saved (in the device library|on this device)/}).waitFor()
    await page.reload()
    await page.locator('.wb-nav [data-do=open]').click()
    await page.locator('.ft-project-item').filter({hasText:'Clip tint test'}).first().click()
    await check(a, purple, false)
    assert.equal((await check(c, blue, true)).wave, copied.wave)

    // Return the copy to its original track, next to the unpinned original.
    const original = await clip(a).getAttribute('data-clip-id')
    const returned = await drag(c, a, {offset:(await clip(a).boundingBox()).width + 30})
    const before = await appearance(returned)
    await setColor(a, red)
    const local = await appearance(a.locator('.ft-st-clip[data-clip-id="' + original + '"]'))
    assert.equal(local.tint, red)
    assert.equal(local.pinned, '')
    assert.notEqual(local.wave, before.wave)
    assert.deepEqual(await appearance(returned), before)
    assert.deepEqual(errors, [])
    console.log('Audio clip tints passed: preview, move, undo/redo, Alt-copy, recolor, repeat move, save/reopen, mixed tints')
} catch (error) {
    console.error(errors, await page.locator('.fs-toast,dialog[open]').allTextContents())
    throw error
} finally {
    await browser.close()
}
