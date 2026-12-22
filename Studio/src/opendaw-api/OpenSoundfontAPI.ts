import {fluidPacks, studioSoundfont} from "../flowtu/StudioSoundfonts"
import {uprightPiano} from "../flowtu/upright-piano"
import {installedCataloguesOnly, libraryRoot, libraryRequest, selfHostedLibrary, readLocalIndex} from "./LibraryHost"
import {asDefined, Lazy, Procedure, unitValue, UUID} from "@opendaw/lib-std"
import {Soundfont, SoundfontMetaData} from "@opendaw/studio-adapters"

import {SoundfontIndex} from "./SoundfontIndex"
import {fetchIndex} from "./IndexFetch"
import {Promises} from "@opendaw/lib-runtime"

export class OpenSoundfontAPI {
    static readonly ApiRoot = "https://api.opendaw.studio/soundfonts"
    static readonly FileRoot = libraryRoot("soundfonts")
    static readonly IndexFile = `${OpenSoundfontAPI.FileRoot}/index.json`

    @Lazy
    static get(): OpenSoundfontAPI {return new OpenSoundfontAPI()}

    readonly #memoized: () => Promise<SoundfontIndex> = Promises.memoizeAsync(() =>
        (selfHostedLibrary ? readLocalIndex(OpenSoundfontAPI.IndexFile) : fetchIndex(OpenSoundfontAPI.IndexFile, libraryRequest)).then(json => SoundfontIndex.schema.parse(json)))

    private constructor() {}

    async tree(): Promise<SoundfontIndex> {
        const remote = installedCataloguesOnly ? undefined : await this.#memoized().catch(() => undefined)
        const local = {name: "FluidR3 GM", soundfonts: fluidPacks.map(pack => pack.font)}
        return {version: 1, folders: [local, ...(remote?.folders ?? [])]}
    }

    async all(): Promise<ReadonlyArray<Soundfont>> {return SoundfontIndex.flatten(await this.tree())}

    async get(uuid: UUID.Bytes): Promise<Soundfont> {
        const uuidAsString = UUID.toString(uuid)
        if (uuidAsString === uprightPiano.uuid) return uprightPiano
        const local = studioSoundfont(uuidAsString)
        if (local) return local
        // Resolve an older external reference on demand, even if startup used local catalogues.
        return this.#memoized().then(tree => asDefined(SoundfontIndex.flatten(tree)
            .find(({uuid}) => uuid === uuidAsString), "Could not find Soundfont"))
    }

    async load(uuid: UUID.Bytes, progress: Procedure<unitValue>): Promise<[ArrayBuffer, SoundfontMetaData]> {
        return this.get(uuid).then(async soundfont => {
            const bundled = soundfont.uuid === uprightPiano.uuid ? "instruments/upright-piano-kw.sf2" : studioSoundfont(soundfont.uuid)?.url
            const url = bundled ? `${import.meta.env.BASE_URL}${bundled}`
                : `${OpenSoundfontAPI.FileRoot}/${soundfont.uuid}`
            return fetch(url, bundled ? {credentials: "same-origin"} : libraryRequest)
                .then(response => {
                    if (!response.ok) throw new Error("Soundfont download failed: " + response.status)
                    let loaded = 0
                    return new Promise<ArrayBuffer>((resolve, reject) => {
                        const reader = asDefined(response.body, "No body in response").getReader()
                        const chunks: Array<Uint8Array> = []
                        const nextChunk = ({done, value}: ReadableStreamReadResult<Uint8Array>) => {
                            if (done) {
                                resolve(new Blob(chunks as Array<BlobPart>).arrayBuffer())
                            } else {
                                chunks.push(value)
                                loaded += value.length
                                progress(loaded / soundfont.size)
                                reader.read().then(nextChunk, reject)
                            }
                        }
                        reader.read().then(nextChunk, reject)
                    })
                })
                .then(buffer => {
                    if (bundled && buffer.byteLength !== soundfont.size) throw new Error("Incomplete SoundFont · " + soundfont.name)
                    return [buffer, soundfont] as [ArrayBuffer, SoundfontMetaData]
                })
        })
    }
}

