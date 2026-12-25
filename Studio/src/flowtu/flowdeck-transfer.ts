export type DeckClip = {
    id: string
    at: number
    start: number
    end: number
    sourceEnd: number
    track: {label: string; audioUrl: string; sourceKey?: string}
}
export type DeckTransfer = {
    projectKey: string
    selected: string | null
    studioScope: string[]
    clips: DeckClip[]
    files: Record<string, Blob>
    fullLengthIds: string[]
    returnUrl: string
    accountId: string
    preserveStudioEdits?: boolean
    viewport?: {zoom: number; x: number; y: number}
}
export type DeckAnchor = {
    id: string
    regionId: string
    sampleId: string
    source: string
    sourceEnd: number
    at: number
    start: number
    end: number
}
export type DeckSnapshot = {archive: Blob; regions: DeckAnchor[]; revision: string}
export type DeckChange = {id: string; deleted: true} | {id: string; at: number; start: number; end: number}
export const deckReturnKey = 'flowtu.studio.return'
export const validDeckId = (id: string) => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)

function access<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        const opening = indexedDB.open('flowtu-studio-transfers', 1)
        opening.onupgradeneeded = () => opening.result.createObjectStore('transfers')
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
            const db = opening.result
            try {
                const tx = db.transaction('transfers', mode)
                const request = operation(tx.objectStore('transfers'))
                tx.oncomplete = () => {db.close(); resolve(request.result)}
                tx.onabort = () => {db.close(); reject(tx.error)}
            } catch (error) {
                db.close(); reject(error)
            }
        }
    })
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object'
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 2048
const seconds = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const list = (value: unknown): value is string[] => Array.isArray(value) && value.every(text)

export function parseDeckTransfer(data: unknown, origin: string): DeckTransfer {
    const invalid = () => new Error('未找到有效的主站音轨，请在同一浏览器从主站重新打开。')
    if (!object(data) || !text(data.projectKey) || !(data.selected === null || text(data.selected)) ||
        !Array.isArray(data.clips) || !data.clips.length || data.clips.length > 64 || !object(data.files) ||
        !text(data.returnUrl) || !text(data.accountId) ||
        data.preserveStudioEdits !== undefined && typeof data.preserveStudioEdits !== 'boolean') throw invalid()
    let destination: URL
    try {destination = new URL(data.returnUrl, origin)} catch {throw invalid()}
    if (destination.origin !== origin || destination.username || destination.password ||
        /^\/studio(?:-next)?(?:\/|$)/i.test(destination.pathname)) throw invalid()
    const scope = data.studioScope ?? (data.selected ? ['node', data.selected] : ['arrangement'])
    if (!list(scope) || !(scope.length === 1 && scope[0] === 'arrangement' ||
        scope[0] === 'node' && scope[1] === data.selected && (scope.length === 2 ||
            scope.length === 3 && scope[2] === 'stems'))) throw invalid()
    const fullLengthIds = data.fullLength === true ? data.clips.map(clip => clip?.id) : data.fullLengthIds ?? []
    if (!list(fullLengthIds) || fullLengthIds.length > 64) throw invalid()
    const ids = new Set<string>()
    let bytes = 0
    for (const clip of data.clips) {
        if (!object(clip) || !text(clip.id) || ids.has(clip.id) || !object(clip.track) ||
            !text(clip.track.label) || (!text(clip.track.audioUrl) && !text(clip.track.sourceKey)) ||
            clip.track.sourceKey !== undefined && !text(clip.track.sourceKey) || !seconds(clip.at) ||
            !seconds(clip.start) || !seconds(clip.end) || !seconds(clip.sourceEnd) ||
            (clip.end <= clip.start && !fullLengthIds.includes(clip.id))) throw invalid()
        const file = Object.hasOwn(data.files, clip.id) ? data.files[clip.id] : undefined
        if (!(file instanceof Blob) || !file.size) throw invalid()
        bytes += file.size
        ids.add(clip.id)
    }
    if (fullLengthIds.some(id => !ids.has(id))) throw invalid()
    if (bytes > 512 * 1024 * 1024) throw new Error('主站音频总量超过 512 MiB。')
    return {...data, studioScope: scope, fullLengthIds, returnUrl: destination.href} as DeckTransfer
}

export async function readDeckTransfer(id: string) {
    if (!validDeckId(id)) throw new Error('未找到有效的主站音轨，请在同一浏览器从主站重新打开。')
    return parseDeckTransfer(await access('readonly', store => store.get(id)), location.origin)
}

// 同一聊天批次可以只选择部分声部，不能用另一组轨道的工程覆盖它。
const snapshotKey = (deck: DeckTransfer) => {
    const key = ['studio-project-v2', deck.accountId, deck.projectKey, ...deck.studioScope]
    if (deck.studioScope[2] === 'stems') key.push(JSON.stringify(deck.clips.map(c => c.id).sort()))
    return key
}
export const readDeckSnapshot = (deck: DeckTransfer): Promise<DeckSnapshot | undefined> =>
    access('readonly', store => store.get(snapshotKey(deck)))
export const removeDeckTransfer = (id: string) => access('readwrite', store => store.delete(id))

export async function saveDeckSnapshot(deck: DeckTransfer, snapshot: Omit<DeckSnapshot, 'revision'>, previous?: string) {
    const revision = crypto.randomUUID(), key = snapshotKey(deck)
    let conflict = false
    try {
        await access('readwrite', store => {
            const read = store.get(key)
            read.onsuccess = () => {
                if (read.result?.revision !== previous) {
                    conflict = true
                    store.transaction.abort()
                } else store.put({...snapshot, revision}, key)
            }
            return read
        })
    } catch (error) {
        if (conflict) throw new Error('另一个窗口已保存此工程，请先另存副本。')
        throw error
    }
    return revision
}
