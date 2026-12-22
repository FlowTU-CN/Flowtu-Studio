import {BoxGraph} from '@opendaw/lib-box'
import {ByteArrayInput, Option, UUID} from '@opendaw/lib-std'
import {PresetHeader} from '@opendaw/studio-adapters'
import {AudioFileBox, BoxIO, MetaDataBox, SoundfontFileBox, WerkstattDeviceBox} from '@opendaw/studio-boxes'
import {type ProjectProfile, SampleStorage, SoundfontStorage, Workers} from '@opendaw/studio-core'
import type {StudioRoom} from './StudioRoomTransport'
import {airSpecForTag} from './airwindows-spec.mjs'
import {retainedInstrumentOrigin} from './retained-preset-resources'

type AssetRoom = Pick<StudioRoom,'putAsset'|'getAsset'>
type Storage = Pick<typeof Workers.Opfs,'read'|'write'|'exists'>
const encoder = new TextEncoder()
const decoder = new TextDecoder()

// Prefix each part except the last with its byte count. Audio never passes through JSON/base64.
function pack(...parts:Uint8Array[]) {
    const size = parts.reduce((total, part) => total + part.length, (parts.length - 1) * 4)
    const bytes = new Uint8Array(size)
    const view = new DataView(bytes.buffer)
    let offset = 0
    parts.forEach((part, index) => {
        if (index < parts.length - 1) {
            view.setUint32(offset, part.length)
            offset += 4
        }
        bytes.set(part, offset)
        offset += part.length
    })
    return bytes
}

function unpack(bytes:Uint8Array, count:number) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 0
    return Array.from({length:count}, (_, index) => {
        if (index === count-1) return bytes.subarray(offset)
        const length = view.getUint32(offset)
        offset += 4
        if (length > bytes.length-offset) throw Error('协作资源数据不完整。')
        const part = bytes.subarray(offset, offset + length)
        offset += length
        return part
    })
}

function checkId(id:string) {
    if (typeof id !== 'string' || !/^[asc]/.test(id) || !UUID.validateString(id.slice(1)))
        throw Error('无效的协作资源编号。')
    return id
}

export function boxResource(name:string, uuid:string) {
    if (name === AudioFileBox.ClassName) return checkId('a'+uuid)
    if (name === SoundfontFileBox.ClassName) return checkId('s'+uuid)
    return undefined
}

export function checkDevice(name:string, code?:unknown) {
    // Built-in Airwindows DSP is installed with the client. The literal marker
    // is its complete wire representation. Never strip whitespace or comments.
    if (name===WerkstattDeviceBox.ClassName && airSpecForTag(code)) return
    if (['ApparatDeviceBox','WerkstattDeviceBox','SpielwerkDeviceBox','WclapDeviceBox',
        'WclapInstrumentBox','ShadertoyBox'].includes(name))
        throw Error('共享工程暂不支持脚本设备和 WebCLAP 插件。')
}

// Auditioning a deleted MIDI clip can reinstate a saved instrument and its
// inserts. Inspect the whole preset graph without creating a project or engine.
export function checkRetainedPreset(origin:unknown, value:unknown) {
    if (origin!==retainedInstrumentOrigin) return []
    const preset = typeof value==='string' ? JSON.parse(value) : null
    if (typeof preset!=='string') throw Error('协作工程的乐器预设格式有误。')
    const bytes = Uint8Array.from(atob(preset), c=>c.charCodeAt(0)).buffer
    const header = new ByteArrayInput(bytes)
    if (header.readInt()!==PresetHeader.MAGIC_HEADER_OPEN || header.readInt()!==PresetHeader.FORMAT_VERSION)
        throw Error('协作工程的乐器预设版本不兼容。')
    const graph = new BoxGraph(Option.wrap(BoxIO.create))
    graph.fromArrayBuffer(bytes.slice(8),false)
    const boxes = graph.boxes()
    for (const box of boxes) {
        checkDevice(box.name,box instanceof WerkstattDeviceBox ? box.code.getValue() : undefined)
        if (box instanceof MetaDataBox && box.origin.getValue()===retainedInstrumentOrigin)
            throw Error('协作工程不支持嵌套的乐器预设。')
    }
    return boxes
}

export function collectProjectAssets(profile:ProjectProfile) {
    const ids = new Set<string>()
    const collect = (box:{name:string,address:{uuid:UUID.Bytes}}) => {
        const id = boxResource(box.name,UUID.toString(box.address.uuid))
        if (id) ids.add(id)
    }
    for (const box of profile.project.boxGraph.boxes()) {
        checkDevice(box.name,box instanceof WerkstattDeviceBox ? box.code.getValue() : undefined)
        collect(box)
        if (box instanceof MetaDataBox)
            checkRetainedPreset(box.origin.getValue(),box.value.getValue()).forEach(collect)
    }
    return ids
}

function resourceFiles(id:string) {
    const sample = id[0]==='a'
    const path = (sample ? SampleStorage.Folder : SoundfontStorage.Folder)+'/'+id.slice(1)+'/'
    return (sample ? ['meta.json','peaks.bin','audio.wav'] : ['meta.json','soundfont.sf2']).map(file=>path+file)
}

function validateResource(id:string, parts:Uint8Array[]) {
    const meta = JSON.parse(decoder.decode(parts[0]))
    const data = parts[parts.length-1]
    if (!meta || typeof meta !== 'object' || Array.isArray(meta) || data.length < 12 ||
        decoder.decode(data.subarray(0,4)) !== 'RIFF' ||
        decoder.decode(data.subarray(8,12)) !== (id[0]==='a' ? 'WAVE' : 'sfbk'))
        throw Error('协作音频或音色文件无效。')
}

/** The room stores immutable assets separately. Installation finishes before YSync exposes a new clip. */
export class CollabProjectAssets {
    readonly #room:AssetRoom
    readonly #storage:Storage
    readonly #known = new Set<string>()
    readonly #check:()=>void
    #cover?:{id:string,bytes:ArrayBuffer}

    constructor(room:AssetRoom, check:()=>void, storage:Storage=Workers.Opfs) {
        this.#room = room
        this.#storage = storage
        this.#check = check
    }

    has(id:string) {return this.#known.has(id)}

    async #read(id:string) {
        const paths = resourceFiles(id)
        // Recording finalizes the WAV header, peaks and metadata asynchronously after stop.
        for (let attempt = 0; ; attempt++) {
            this.#check()
            try {
                const parts = await Promise.all(paths.map(path=>this.#storage.read(path)))
                validateResource(id,parts)
                return pack(...parts)
            } catch (cause) {
                if (attempt >= 20) throw Error('协作音频或音色尚未保存到本机，请确认资源可用后重新共享。',{cause})
                await new Promise(resolve=>setTimeout(resolve,Math.min(1200,100+attempt*100)))
            }
        }
    }

    async encode(update:Uint8Array, ids:Set<string>, profile:ProjectProfile) {
        const cover = profile.cover.unwrapOrNull()
        const coverId = profile.coverId
        if (cover && coverId) ids.add('c'+coverId)
        const list:string[] = []
        for (const id of ids) {
            checkId(id)
            if (this.#known.has(id)) continue
            if (id[0]==='a') profile.project.keepSampleInStorage(UUID.parse(id.slice(1)))
            const data = id[0]==='c' && cover ? new Uint8Array(cover) : await this.#read(id)
            this.#check()
            await this.#room.putAsset(id,data)
            this.#known.add(id)
            list.push(id)
        }
        return pack(encoder.encode(JSON.stringify({version:1,assets:list})),update)
    }

    async decode(packet:Uint8Array) {
        const [header,update] = unpack(packet,2)
        if (header.length > 1024*1024 || !update.length) throw Error('无效的协作工程数据。')
        const manifest = JSON.parse(decoder.decode(header))
        if (manifest?.version !== 1 || !Array.isArray(manifest.assets)) throw Error('协作工程格式不兼容。')
        for (const id of manifest.assets) {
            checkId(id)
            if (this.#known.has(id)) continue
            this.#check()
            if (id[0]==='c') {
                const bytes = await this.#room.getAsset(id)
                this.#cover = {id,bytes:bytes.slice().buffer}
            } else {
                const paths = resourceFiles(id)
                const existing = await Promise.all(paths.map(path=>this.#storage.exists(path)))
                if (!existing.every(Boolean)) {
                    const parts = unpack(await this.#room.getAsset(id),paths.length)
                    validateResource(id,parts)
                    this.#check()
                    // Never overwrite another local project's samples. Only fixed, UUID-qualified paths.
                    for (let i = paths.length-1; i>=0; i--) {
                        // OpfsWorker writes data.buffer. Each file needs a standalone ArrayBuffer.
                        if (!existing[i]) await this.#storage.write(paths[i],parts[i].slice())
                    }
                }
            }
            this.#known.add(id)
        }
        return update
    }

    applyCover(profile:ProjectProfile) {
        if (this.#cover && this.#cover.id === 'c'+profile.coverId) {
            profile.setFetchedCover(this.#cover.bytes)
            this.#cover = undefined
        }
    }
}
