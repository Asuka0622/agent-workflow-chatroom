// Inspect the surrounding page only. Never interact with the challenge or read its frame.
function relayVisible(el) {
  if (!el || el.closest('[hidden],[aria-hidden=true],.ds-markdown,[data-testid=message_content],textarea,[contenteditable=true]')) return false
  const rect=el.getBoundingClientRect()
  return rect.width>0 && rect.height>0 && getComputedStyle(el).visibility!=='hidden'
}
function relayVerification() {
  const frames='iframe[src*="captcha" i],iframe[src*="rmc.bytedance.com"],iframe[title*="验证"],iframe[title*="challenge" i],iframe[id*="captcha" i],#tcaptcha_transform_dy,#captcha_container,#captcha_container_v2'
  if ([...document.querySelectorAll(frames)].some(relayVisible)) return true
  return [...document.querySelectorAll('[role=dialog],dialog,[aria-modal=true],[class*=captcha i],[id*=captcha i],h1,h2,h3,div,span,p')].some(el=>{
    if(el.childElementCount>0) return false
    return /^(请完成真人验证后继续|请完成人机验证|请将元素拖拽至合适的位置|请完成安全验证|Verify you are human|Please complete the security check)[。！.!]?$/i.test(el.textContent.trim()) &&
      !el.closest('.ds-message,[data-testid=send_message],[data-testid=receive_message]') && relayVisible(el)
  })
}
function relaySendFailed() {
  return [...document.querySelectorAll('div,span,p,[role=alert]')].some(el=>
    !el.childElementCount && /^(消息未能发送，请稍后重试|消息发送失败，请重试|Failed to send message[.,]? Please try again)[。！.!]?$/i.test(el.textContent.trim()) &&
    !el.closest('.ds-message,[data-testid=send_message],[data-testid=receive_message]') && relayVisible(el))
}

// Runs in the extension world. Require a real attachment preview before posting.
async function relayAttachFiles(files,box,valid,sameThread){
  if(!files?.length)return true
  try{
    let area=box.parentElement
    let picker
    for(let depth=0;area&&depth<8&&area!==document.body;depth++,area=area.parentElement){
      const matches=[...area.querySelectorAll('input[type=file]:not(:disabled)')].filter(input=>{
        if(files.length>1&&!input.multiple)return false
        const accept=input.accept.toLowerCase().split(',').map(x=>x.trim()).filter(Boolean)
        return files.every(f=>!accept.length||accept.some(v=>v==='*/*'||(v.startsWith('.')?f.name.toLowerCase().endsWith(v):v.endsWith('/*')?f.mimeType.startsWith(v.slice(0,-1)):f.mimeType===v)))
      })
      if(matches.length===1){picker=matches[0];break}
    }
    if(!picker||picker.files.length||!area||new Set(files.map(f=>f.name)).size!==files.length)return false
    const previews=()=>[...area.querySelectorAll('img[src^="blob:"],img[src^="data:image"],[data-testid*="attachment-item"]')].filter(e=>e.getClientRects().length)
    const evidence=f=>area.innerText.includes(f.name)||[...area.querySelectorAll('[title],[alt]')].some(e=>e.getClientRects().length&&(e.title===f.name||e.alt===f.name))
    const idle=()=>box.isConnected&&area.isConnected&&sameThread()&&!(box.value??box.innerText).trim()
    if(previews().length||files.some(evidence)||!await valid()||!idle())return false
    const dt=new DataTransfer()
    for(const f of files){
      const bytes=Uint8Array.from(atob(f.data),c=>c.charCodeAt(0))
      dt.items.add(new File([bytes],f.name,{type:f.mimeType}))
    }
    picker.files=dt.files
    picker.dispatchEvent(new Event('change',{bubbles:true}))
    let stable=0
    for(let i=0;i<80;i++){
      await new Promise(r=>setTimeout(r,500))
      if(!idle()||i%5===0&&!await valid()||/上传失败|不支持该|上传出错|upload failed|unsupported file/i.test(area.innerText))return false
      const visible=files.every(evidence)||(files.every(f=>f.mimeType.startsWith('image/'))&&previews().length===files.length)
      if(!visible||area.querySelector('progress,[role=progressbar],[aria-busy=true]')||/上传中|解析中|uploading/i.test(area.innerText)){stable=0;continue}
      if(++stable>=3)return await valid()&&idle()
    }
  }catch{}
  return false
}
