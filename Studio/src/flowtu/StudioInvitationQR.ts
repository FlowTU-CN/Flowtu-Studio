import {encode} from './vendor/uqr/index.mjs'

/** Keep the invite fragment local. Never include it in requests, logs or error messages. */
export function drawInvitationQR(canvas:HTMLCanvasElement,link:string):void{
    // Clear any previous invitation, including if validation or encoding fails.
    canvas.width=canvas.height=0
    const invalid=new TypeError('Expected an absolute HTTPS invitation link.')
    let url:URL
    try{url=new URL(link)}catch{throw invalid}
    if(url.protocol!=='https:'||url.username||url.password||!/^https:\/\/[^/\\\s]/i.test(link)||/[\s\\]/.test(link))
        throw invalid
    const {size,data}=encode(link,{ecc:'M',border:4,boostEcc:true})
    const scale=Math.max(4,Math.ceil(300/size))
    canvas.width=canvas.height=size*scale
    const ctx=canvas.getContext('2d')
    if(!ctx)throw new Error('QR canvas unavailable.')
    ctx.fillStyle='#fff'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.fillStyle='#000'
    for(let y=0;y<size;y++){
        for(let x=0;x<size;x++)if(data[y][x])ctx.fillRect(x*scale,y*scale,scale,scale)
    }
}
