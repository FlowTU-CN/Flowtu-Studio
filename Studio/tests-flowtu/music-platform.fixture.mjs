import assert from 'node:assert/strict'

export const me='/api/e/me/',quotes=me+'studio/quotes',order=quotes+'/q'
export const ok=data=>Response.json({ok:true,data})
export function fixture({kinds=['song-gen'],steps,intercept,audio}={}){
    const requests=[],calls=[]
    let quote
    const fetch=async(path,init)=>{
        const body=typeof init.body==='string'?JSON.parse(init.body):init.body
        calls.push({path,body,method:init.method??'GET'})
        assert.equal(init.mode,'same-origin')
        assert.equal(init.credentials,'same-origin')
        assert.equal(init.redirect,'error')
        assert.equal(init.cache,'no-store')
        const reply=await intercept?.(path,body,quote,init)
        if(reply)return reply
        if(path===me+'studio-models')return ok({studioV1:{providers:['lyria','mureka'].map(provider=>
            ({provider,enabled:true,kinds,hifi:true}))}})
        if(path.startsWith('/api/e/lyria-songs/'))return ok({studio:{versionKey:path.split('/').at(-1),history:'signed'}})
        if(path===me+'references')return ok({refId:'ref-1',state:'ready'})
        if(path===me+'references/ref-1'&&init.method==='DELETE')return new Response(null,{status:204})
        if(path===quotes){
            requests.push(body)
            const {executionId,provider,kind}=body
            const plan=steps??[kind]
            quote={executionId,provider,kind,quoteId:'q',unitCredits:10,maxCredits:10*plan.length,status:'quoted',
                steps:plan.map((kind,i)=>({step:i+1,kind,status:'pending'}))}
            return ok(quote)
        }
        if(path===order+'/confirm'){
            const step=quote.steps.find(s=>s.status==='pending')
            assert.deepEqual(body,{accepted:true,maxCredits:quote.maxCredits,step:step.step})
            Object.assign(step,{status:'succeeded',songKey:quote.provider==='lyria'?'lyria-song':'song'})
            quote.status=quote.steps.at(-1).status==='succeeded'?'succeeded':'running'
            return ok({})
        }
        if(path===order)return ok(quote)
        if(path===order+'/cancel')return ok({})
        if(path===me+'songs/song/audio'||path===me+'songs/lyria-song/audio')
            return audio?.()??new Response('uncut song',{headers:{'content-type':'audio/mpeg'}})
        assert.fail('Unexpected request '+path)
    }
    return {fetch,requests,calls}
}
