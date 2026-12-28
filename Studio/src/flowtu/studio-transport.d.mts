export function studioPath(path:string, base?:string):string
export const projectEndpoint:string
export const musicEndpoint:string
export const analysisEndpoint:string
export function isPortalOrigin():boolean
export function hasAnalysisHost():boolean
export function portalSession():string|null
export function platformFetch(path:string, init?:RequestInit):Promise<Response>
export function songDetailPath(key:string):string|undefined
