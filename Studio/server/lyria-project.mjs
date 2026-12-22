import {createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID} from 'node:crypto'
import {fail} from './lyria-session.mjs'

// An immutable project asset, independent of cookies, RAM and wall time.
// The model key never travels in the asset. Bind both the version and the
// format to the ciphertext, so a swapped part fails before a paid request.
const format='flowtu/lyria-4/audio-part/v1'
const keyFor=(secret,version)=>hkdfSync('sha256',secret,version,format,32)
export function sealPart(secret,part,duration){
    const version='p1-'+randomUUID()
    const iv=randomBytes(12)
    const cipher=createCipheriv('aes-256-gcm',keyFor(secret,version),iv)
    const {data,...inlineData}=part.inlineData
    // Keep every provider field. Store canonical base64 as binary to avoid
    // inflating large, lossless projects by another third.
    const meta=Buffer.from(JSON.stringify({duration,part:{...part,inlineData}}))
    const length=Buffer.alloc(4)
    length.writeUInt32BE(meta.length)
    const body=[length,meta,Buffer.from(data,'base64')].map(b=>cipher.update(b))
    const tail=cipher.final()
    return {version,asset:Buffer.concat([iv,cipher.getAuthTag(),...body,tail])}
}
export function openPart(secret,version,asset){
    try{
        if(!/^p1-[a-f0-9-]{36}$/.test(version)||!Buffer.isBuffer(asset)||asset.length<33)throw Error()
        const decipher=createDecipheriv('aes-256-gcm',keyFor(secret,version),asset.subarray(0,12))
        decipher.setAuthTag(asset.subarray(12,28))
        const data=Buffer.concat([decipher.update(asset.subarray(28)),decipher.final()])
        const end=4+data.readUInt32BE()
        const {part,duration}=JSON.parse(data.toString('utf8',4,end))
        part.inlineData.data=data.toString('base64',end)
        return {history:'signed',duration,part}
    }catch{
        throw fail(409,'无法读取工程签名，请使用生成时的 Lyria 密钥并检查工程文件。')
    }
}
