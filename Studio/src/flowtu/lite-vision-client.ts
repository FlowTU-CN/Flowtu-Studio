import {studioFetch, studioRoutes, readStudioJson} from './studio-api.ts'
interface SampledFrame {time: number; thumbnail: string}
interface VisionScene {
    thumbnail: string
    keyframeTime: number
    start: number
    end: number
    motion: number
    brightness: number
    warmth: number
    boundary: string
    contextFrames?: SampledFrame[]
}
export interface LiteVisionDescription {title:string; observation:string; musicPrompt:string; startsNewBeat?:boolean; mood?:string}
const route = studioRoutes['score-vision']

export async function describeStudioFrames(scenes: VisionScene[], language: string, signal: AbortSignal):
    Promise<{model:string; scenes:LiteVisionDescription[]} | undefined> {
    if (!scenes.length) return
    const capabilities = await studioFetch(route, {signal, headers:{Accept:'application/json'}})
    if (capabilities.status === 404) return
    const config = await readStudioJson(capabilities)
    if (!capabilities.ok) throw new Error(config.error || 'Studio vision service is unavailable (' + capabilities.status + ').')
    if (!config.configured) return
    const descriptions: LiteVisionDescription[] = []
    let model: string | undefined
    for (let i = 0; i < scenes.length; i += 6) {
        const batch = scenes.slice(i, i + 6).map((scene, j) => ({...scene, id:'s' + (i + j + 1)}))
        // A platform 429 does not guarantee the original request was never run.
        const response = await studioFetch(route, {method:'POST', signal,
            headers:{'Content-Type':'application/json', Accept:'application/json'},
            body:JSON.stringify({language, scenes:batch, previous:descriptions.at(-1)})})
        const result = await readStudioJson(response)
        if (!response.ok) {
            if (response.status === 503 && result.code === 'not_configured' && !descriptions.length) return
            throw new Error(typeof result.error === 'string' ? result.error : 'Vision analysis failed (' + response.status + ').')
        }
        if (!Array.isArray(result.scenes) || result.scenes.length !== batch.length || typeof result.model !== 'string' || (model && result.model !== model))
            throw new Error('Vision model or scene count changed during analysis.')
        model = result.model
        for (const [j, row] of result.scenes.entries()) {
            if (!row || batch[j].id !== row.id || !['title','observation','musicPrompt'].every(key => typeof row[key] === 'string' && row[key].trim()))
                throw new Error('The vision descriptions do not match the selected scenes.')
            descriptions.push({title:row.title, observation:row.observation, musicPrompt:row.musicPrompt,
                ...(typeof row.startsNewBeat === 'boolean' ? {startsNewBeat:row.startsNewBeat} : {}),
                ...(typeof row.mood === 'string' ? {mood:row.mood} : {})})
        }
    }
    return {model:model!, scenes:descriptions}
}
