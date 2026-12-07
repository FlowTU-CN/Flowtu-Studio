import {t} from '../analysis-language.ts'

// Keep the Beta trace model, with a native Studio view. This entry has no Vue
// host or /assets/studio-loom.js dependency and is rebuilt with the editor.
export async function openLoomMonitor(run, opener) {
  const dialog=document.createElement('dialog')
  dialog.className='flowtu-video-import ft-analysis-progress'
  const title=document.createElement('h2'), list=document.createElement('ol'), close=document.createElement('button')
  let follow=run.snapshot.state==='active',timer
  close.type='button';close.textContent=t('Close');close.onclick=()=>dialog.close()
  dialog.append(title,list,close)
  const update=()=>{
    const state=run.snapshot;title.textContent=state.title
    if(state.state==='active')follow=true
    if(state.state==='done'&&follow&&!timer)timer=setTimeout(()=>{if(dialog.open)dialog.close()},600)
    list.replaceChildren(...state.stages.map(stage=>{
      const row=document.createElement('li');row.dataset.state=stage.state
      row.textContent=[stage.label,stage.status,typeof stage.detail==='function'?stage.detail():stage.detail].filter(Boolean).join(' · ')
      return row
    }))
  }
  run.addEventListener('change',update)
  dialog.onclose=()=>{clearTimeout(timer);run.removeEventListener('change',update);dialog.remove();if(opener?.isConnected)opener.focus()}
  document.body.append(dialog);update();dialog.showModal()
}
