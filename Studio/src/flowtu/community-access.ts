// Shared by the lightweight visitor page and Studio. Keep DAW imports out of this module.
export const endpoint='/api/flowtu/templates'
export type Access='demo'|'remix'|'project'
export type Entry={id:string,title:string,description:string,bpm:number,key:string,seconds:number,access:Access,originalAccess?:Access,listed:boolean}
export const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)
export function isEntry(item:unknown):item is Entry{
    if(!item||typeof item!=='object')return false
    const entry=item as Partial<Entry>
    return validId(entry.id)&&typeof entry.title==='string'&&typeof entry.description==='string'&&
        Number.isFinite(entry.seconds)&&Number.isFinite(entry.bpm)&&typeof entry.key==='string'&&
        (entry.access==='demo'||entry.access==='remix'||entry.access==='project')&&typeof entry.listed==='boolean'
}

export function authorRequest(path:string,init:RequestInit={}){
    // The standalone page defaults to no-referrer. Same-origin writes require a
    // verifiable Origin. Never forward the form or its headers on redirects.
    return fetch(endpoint+path,{...init,mode:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',
        headers:{...init.headers,'X-Flowtu-Template':'1'}})
}
export async function myTemplates(signal?:AbortSignal){
    const response=await authorRequest('?mine=1',{signal})
    if(response.status===403)return
    if(!response.ok)throw Error()
    const data=await response.json()
    if(data?.canPublish!==true)return
    if(!Array.isArray(data.items))throw Error()
    const origin=typeof data.publicOrigin==='string'&&/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(data.publicOrigin)
        ?data.publicOrigin:location.origin
    return {items:data.items.filter(isEntry) as Entry[],origin}
}

const phrases={
    mine:['我的社区','My community','Mi comunidad','Minha comunidade','マイコミュニティ','내 커뮤니티'],
    templates:['我的模版','My templates','Mis plantillas','Meus modelos','マイテンプレート','내 템플릿'],
    restricted:['请在发布作品的本机 Studio 中管理。','Manage your music in the local Studio that published it.','Gestiona tu música desde el Studio local donde la publicaste.','Gerencie suas músicas no Studio local usado para publicar.','公開した端末の Studio から管理してください。','게시한 기기의 Studio에서 관리해 주세요.'],
    empty:['还没有发布的作品。','You haven’t published any tracks yet.','Aún no has publicado obras.','Você ainda não publicou músicas.','公開した作品はまだありません。','아직 게시한 곡이 없습니다.'],
    saving:['保存中…','Saving…','Guardando…','Salvando…','保存中…','저장 중…'],
    save:['保存更改','Save changes','Guardar cambios','Salvar alterações','変更を保存','변경 사항 저장'],
    saved:['已保存','Saved','Guardado','Salvo','保存しました','저장됨'],
    manage:['管理','Manage','Gestionar','Gerenciar','管理','관리'],
    failed:['操作失败，请重试。','Could not complete the action. Try again.','No se pudo completar. Inténtalo otra vez.','Não foi possível concluir. Tente novamente.','操作に失敗しました。もう一度お試しください。','실패했습니다. 다시 시도해 주세요.'],
    remove:['撤下','Unpublish','Retirar','Despublicar','公開を終了','게시 취소'],
    confirm:['确认撤下这首作品？原链接将失效。','Unpublish this track? The existing link will stop working.','¿Retirar la obra? El enlace dejará de funcionar.','Despublicar esta música? O link deixará de funcionar.','公開を終了しますか？リンクは無効になります。','게시를 취소할까요? 기존 링크는 사용할 수 없게 됩니다.'],
    visibility:['可见范围','Visibility','Visibilidad','Visibilidade','公開範囲','공개 범위'],
    listed:['社区公开','Public','Público','Público','一般公開','전체 공개'],
    shared:['仅持链接者','Unlisted','Solo con enlace','Só com link','リンク限定','링크 공개'],
    permission:['使用权限','Access','Acceso','Acesso','利用権限','사용 권한'],
    demo:['仅试听','Preview only','Solo escucha','Só prévia','試聴のみ','미리 듣기만'],
    remix:['分轨','Stems','Pistas','Faixas','ステム','스템'],
    project:['完整工程','Full project','Proyecto completo','Projeto completo','プロジェクト全体','전체 프로젝트'],
    allow:['允许使用完整工程','Allow full project use','Permitir el uso del proyecto completo','Permitir uso do projeto completo','プロジェクト全体の利用を許可','전체 프로젝트 사용 허용'],
    download:['下载工程','Download project','Descargar proyecto','Baixar projeto','プロジェクトを保存','프로젝트 다운로드'],
    use:['使用模版','Use template','Usar plantilla','Usar modelo','テンプレートを使う','템플릿 사용'],
    scope:['包含工程使用的音色样本，不含未使用的素材库、视频或签名。','Includes instrument samples in use. Unused libraries, videos and signatures are excluded.','Incluye muestras de instrumentos usadas. Se excluyen bibliotecas sin usar, vídeos y firmas.','Inclui as amostras de instrumentos usadas. Exclui bibliotecas não utilizadas, vídeos e assinaturas.','使用中の楽器サンプルも含みます。未使用のライブラリ、動画、署名は除きます。','사용한 악기 샘플도 포함됩니다. 사용하지 않는 라이브러리, 동영상, 서명은 제외됩니다.'],
    warning:['选区仅限制试听。持链接者可下载整个工程，包括选区外、静音轨和剪裁前的原始素材。','The selection limits only the preview. Anyone with the link can download the entire project, including muted tracks, material outside the selection and untrimmed originals.','La selección solo limita la escucha. Quien tenga el enlace podrá descargar todo el proyecto, con pistas silenciadas, contenido fuera de la selección y originales sin recortar.','A seleção limita apenas a prévia. Quem tiver o link poderá baixar o projeto inteiro, incluindo faixas silenciadas, material fora da seleção e originais sem cortes.','選択範囲は試聴のみに適用されます。リンクがあれば誰でも選択範囲外やミュートしたトラック、トリミング前の素材を含むプロジェクト全体をダウンロードできます。','선택 영역은 미리 듣기에만 적용됩니다. 링크가 있는 사람은 누구나 선택 밖의 자료, 음소거 트랙, 자르기 전 원본을 포함한 전체 프로젝트를 다운로드할 수 있습니다.'],
    packing:['正在打包完整工程…','Packaging the full project…','Empaquetando el proyecto completo…','Empacotando o projeto completo…','プロジェクト全体を準備中…','전체 프로젝트를 패키징하는 중…'],
    oversize:['完整工程超过 512 MiB，请减少素材或仅分享试听。','The project exceeds 512 MiB. Reduce its assets or share only a preview.','El proyecto supera los 512 MiB. Reduce los archivos o comparte solo el audio.','O projeto excede 512 MiB. Reduza os arquivos ou compartilhe só a prévia.','プロジェクトが 512 MiB を超えています。素材を減らすか試聴のみを共有してください。','프로젝트가 512 MiB를 초과합니다. 자료를 줄이거나 미리 듣기만 공유하세요.'],
    packError:['工程打包失败，请检查源素材，或仅分享试听。','Could not package the project. Check source files or share only a preview.','No se pudo empaquetar. Comprueba los archivos o comparte solo el audio.','Não foi possível empacotar. Confira os arquivos ou compartilhe só a prévia.','書き出しに失敗しました。素材を確認するか試聴のみを共有してください。','패키징에 실패했습니다. 원본을 확인하거나 미리 듣기만 공유하세요.']
} satisfies Record<string,[string,string,string,string,string,string]>
export function communityText(language:string){
    const index=['zh','en','es','pt','ja','ko'].indexOf(language.split('-')[0])
    return (key:keyof typeof phrases)=>phrases[key][Math.max(0,index)]
}
