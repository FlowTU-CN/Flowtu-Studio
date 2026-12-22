import {createHash} from 'node:crypto'
import {api,mcplink,authBase,opaque,send,ensure,SunoError,jsonBody} from './studio-suno-common.mjs'

const expected={
    registration_endpoint:authBase+'/register/',
    authorization_endpoint:authBase+'/authorize/',
    token_endpoint:authBase+'/token/'
}
const scopes=['api:v0','credits:spend','library:read','library:write','download']
const badMetadata='Suno 的授权配置已变化，请检查官方 MCP 是否可用。'
const denied='Suno 没有完成授权。请返回 Studio 重试。'

async function read(fetcher,url,init,message=badMetadata){
    const res=await send(fetcher,url,init)
    if(!res.ok){
        await res.body?.cancel()
        throw new SunoError(502,message)
    }
    return jsonBody(res,init.signal)
}

async function register(fetcher,redirect,signal){
    // Discover the official resource and issuer, then pin each endpoint before use.
    const resource=await read(fetcher,api+'/.well-known/oauth-protected-resource/mcp',{signal})
    ensure(resource?.resource===mcplink&&Array.isArray(resource.authorization_servers)&&
        resource.authorization_servers.includes(authBase)&&Array.isArray(resource.scopes_supported)&&
        scopes.every(scope=>resource.scopes_supported.includes(scope)),502,badMetadata)
    const issuer=new URL(authBase)
    const auth=await read(fetcher,issuer.origin+'/.well-known/oauth-authorization-server'+issuer.pathname,{signal})
    ensure(auth?.issuer===authBase&&auth.code_challenge_methods_supported?.includes('S256')&&
        auth.token_endpoint_auth_methods_supported?.includes('none')&&
        Object.entries(expected).every(([key,value])=>auth[key]===value),502,badMetadata)
    const registered=await read(fetcher,expected.registration_endpoint,{
        method:'POST',signal,headers:{'Content-Type':'application/json',accept:'application/json'},
        body:JSON.stringify({client_name:'FlowTU Studio',application_type:'native',
            redirect_uris:[redirect],grant_types:['authorization_code'],response_types:['code'],
            token_endpoint_auth_method:'none',scope:scopes.join(' ')})
    },'Suno 未允许注册这个本机回调地址。请以 127.0.0.1 打开 Studio 并检查 Suno 授权条件。')
    ensure(typeof registered?.client_id==='string'&&registered.client_id.length>0&&registered.client_id.length<1024&&
        (!registered.token_endpoint_auth_method||registered.token_endpoint_auth_method==='none')&&
        (!registered.redirect_uris||registered.redirect_uris.includes(redirect)),502,badMetadata)
    return {client:registered.client_id,revocable:auth.revocation_endpoint===authBase+'/revoke_token/'}
}

export function createSunoOAuth(fetcher){
    const clients=new Map()
    return {
        async authorize(session,redirect,signal){
            // A public native client registration is reusable. State and PKCE never are.
            let pendingClient=clients.get(redirect)
            if(!pendingClient){
                if(clients.size>=8)clients.delete(clients.keys().next().value)
                pendingClient=register(fetcher,redirect,signal).catch(e=>{clients.delete(redirect);throw e})
                clients.set(redirect,pendingClient)
            }
            const {client,revocable}=await pendingClient
            signal.throwIfAborted()
            const state=opaque(),verifier=opaque()
            const challenge=createHash('sha256').update(verifier).digest('base64url')
            session.pending={state,verifier,client,revocable,redirect,expires:Date.now()+10*60*1000}
            session.error=''
            return {url:expected.authorization_endpoint+'?'+new URLSearchParams({
                client_id:client,response_type:'code',redirect_uri:redirect,scope:scopes.join(' '),
                resource:mcplink,state,code_challenge_method:'S256',code_challenge:challenge
            })}
        },
        async redeem(session,redirect,params,signal){
            const pending=session.pending
            ensure(pending&&pending.expires>Date.now()&&pending.redirect===redirect&&
                params.getAll('state').length===1&&pending.state===params.get('state'),400,'Suno 登录链接已失效或来自另一浏览器。请在原页面重新登录。')
            session.pending=undefined
            const code=params.get('code')
            if(params.has('error')||!code||code.length>4096||params.getAll('code').length!==1||
                params.has('iss')&&params.get('iss')!==authBase){
                session.error=denied
                throw new SunoError(400,denied)
            }
            try{
                const reply=await read(fetcher,expected.token_endpoint,{
                    signal,method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',accept:'application/json'},
                    body:new URLSearchParams({client_id:pending.client,grant_type:'authorization_code',code,
                        code_verifier:pending.verifier,redirect_uri:redirect,resource:mcplink}).toString()
                },denied)
                signal.throwIfAborted()
                const seconds=Math.min(Number(reply?.expires_in??3600),8*3600)
                ensure(typeof reply?.access_token==='string'&&/^[\x21-\x7e]{1,16384}$/.test(reply.access_token)&&
                    /^bearer$/i.test(reply.token_type)&&Number.isFinite(seconds)&&seconds>=1,502,denied)
                // Do not request offline_access or retain a refresh token.
                session.grant={token:reply.access_token,expires:Date.now()+seconds*1000,
                    client:pending.client,revocable:pending.revocable}
                session.tickets.clear()
                session.error=''
            }catch(e){
                session.error=denied
                throw new SunoError(502,denied)
            }
        },
        async revoke(grant){
            if(!grant?.revocable||grant.expires<=Date.now())return
            try{
                const res=await send(fetcher,authBase+'/revoke_token/',{method:'POST',signal:AbortSignal.timeout(4500),
                    headers:{'Content-Type':'application/x-www-form-urlencoded'},
                    body:new URLSearchParams({token:grant.token,client_id:grant.client,token_type_hint:'access_token'}).toString()})
                await res.body?.cancel()
                return res.ok
            }catch{return false}
        }
    }
}

