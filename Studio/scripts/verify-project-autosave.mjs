// Run with Playwright on NODE_PATH against a local preview built from this checkout.
// node scripts/verify-project-autosave.mjs http://127.0.0.1:4256
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'

const {chromium} = createRequire(import.meta.url)('playwright')
const {origin, hostname} = new URL(process.argv[2])
assert.equal(hostname, '127.0.0.1')
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome', args:['--mute-audio']})

async function projects(page) {
    return page.evaluate(async () => {
        const name = 'flowtu.project-library.v1'
        if (!(await indexedDB.databases()).some(row => row.name === name)) return []
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(name)
            request.onerror = () => reject(request.error)
            request.onsuccess = () => {
                const db = request.result
                const rows = db.transaction('projects').objectStore('projects').getAll()
                rows.onsuccess = () => {db.close(); resolve(rows.result)}
                rows.onerror = () => reject(rows.error)
            }
        })
    })
}
async function readWhen(page, matches) {
    for (let i = 0; i < 100; i++) {
        const rows = await projects(page)
        if (matches(rows)) return rows
        await delay(100)
    }
    assert.fail('Device library did not reach expected state')
}
async function rename(page, title) {
    await page.bringToFront()
    const input = page.locator('.fs-name')
    await input.fill(title)
    await input.press('Enter')
}
async function save(page) {
    await page.locator('.wb-project [data-do=project]').click()
    await page.locator('[data-do=save]:visible').click()
    await page.locator('.ft-project-library input').fill('Manual save')
    await page.locator('.ft-project-primary').click()
}
async function openRecent(page) {
    await page.locator('.wb-nav [data-do=open]').click()
    await page.locator('.ft-project-item').first().click()
    await page.locator('.ft-st-clip').first().waitFor()
}
try {
    // Never attach to a user's profile or invoke a model, cloud save or session endpoint.
    const context = await browser.newContext({viewport:{width:1380,height:920}, serviceWorkers:'block'})
    await context.route('**/*', route => {
        const url = new URL(route.request().url())
        if (url.origin !== origin || route.request().method() !== 'GET') return route.abort()
        if (url.pathname.startsWith('/api/')) return route.fulfill({status:401, json:{}})
        return route.continue()
    })
    const page = await context.newPage()
    await page.goto(origin + '/create?lang=zh')
    await page.locator('.fs-name').waitFor()
    await delay(2500)
    assert.deepEqual(await projects(page), [])
    // A deterministic one-second WAV exercises the same archive path as a real recording.
    await page.evaluate(() => {
        const rate = 44100, bytes = new ArrayBuffer(44 + 2 * rate), view = new DataView(bytes)
        const text = (i, s) => new Uint8Array(bytes).set(new TextEncoder().encode(s), i)
        text(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); text(8, 'WAVEfmt ')
        view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
        view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true)
        view.setUint16(32, 2, true); view.setUint16(34, 16, true)
        text(36, 'data'); view.setUint32(40, 2 * rate, true)
        for (let i = 0; i < rate; i++) view.setInt16(44 + 2 * i, Math.sin(i * 2 * Math.PI * 220 / rate) * 10000, true)
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([bytes], 'Studio 220 Hz.wav', {type:'audio/wav'}))
        document.querySelector('.fs-empty').dispatchEvent(new DragEvent('drop', {dataTransfer, bubbles:true, cancelable:true}))
    })
    await page.locator('.wb-length[data-autosave=saved]').waitFor()
    const [first] = await projects(page)
    assert.ok(first.autosaved && first.size > 10000)
    await rename(page, 'Studio test')
    const [updated] = await readWhen(page, rows => rows.length === 1 && rows[0].name === 'Studio test')
    assert.equal(updated.id, first.id)
    await page.reload()
    await openRecent(page)
    assert.equal(await page.locator('.fs-name').inputValue(), 'Studio test')
    await save(page)
    const [manual] = await readWhen(page, rows => rows.length === 1 && !rows[0].autosaved)
    assert.equal(manual.id, first.id)
    await page.locator('.ft-st-add').click()
    await page.locator('[data-do=audio]:visible').click()
    const later = await readWhen(page, rows => rows.length === 2 && rows.some(row => row.autosaved))
    assert.equal(later.find(row => !row.autosaved).version, manual.version)
    await save(page)
    const [final] = await readWhen(page, rows => rows.length === 1 && rows[0].version !== manual.version)
    assert.equal(final.id, manual.id)

    await rename(page, 'New draft')
    await readWhen(page, rows => rows.some(row => row.name === 'New draft'))
    const second = await context.newPage()
    await second.goto(origin + '/create?lang=en')
    await openRecent(second)
    await rename(page, 'Original tab')
    await readWhen(page, rows => rows.some(row => row.name === 'Original tab'))
    await rename(second, 'Second tab')
    const split = await readWhen(second, rows => rows.length === 3 && rows.some(row => row.name === 'Second tab'))
    assert.deepEqual(split.map(row => row.name).sort(), ['Manual save', 'Original tab', 'Second tab'])
    console.log('Autosave passed: WAV restore, manual checkpoints, independent concurrent drafts.')
} finally {
    await browser.close()
}
