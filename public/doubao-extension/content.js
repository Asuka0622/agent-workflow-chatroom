const modelButton = () => document.querySelector('[data-testid=chat_input_action_model]')
const modelLabel = el => el?.innerText?.trim().split('\n')[0].trim()
function modelOptions(){
  const button=modelButton()
  if(!button)return []
  const linked=document.getElementById(button.getAttribute('aria-controls') || '')
  const menu=linked || (button.getAttribute('aria-expanded')==='true' ? document.querySelector('[role=listbox],[role=menu]') : null)
  if(!menu)return []
  return [...menu.querySelectorAll('[role=option],[role=menuitem],[role=menuitemradio]')].filter(el=>
    el.getBoundingClientRect().width && !el.matches('[aria-disabled=true],:disabled') && modelLabel(el))
}
let previous='', lastReported=0
setInterval(async()=>{
  if(document.hidden)return
  const models=modelOptions().map(modelLabel)
  const current=modelLabel(modelButton())
  const snapshot=JSON.stringify({models,current})
  if(!current || (snapshot===previous && Date.now()-lastReported<6000))return
  if((await chrome.runtime.sendMessage({action:'models',models,current}).catch(()=>null))?.ok){
    previous=snapshot
    lastReported=Date.now()
  }
},500)
// Report only the foreground sign-in or editor state, never conversation text.
;(async () => {
  let reported = '', reportedAt = 0
  async function probe() {
    if (document.hidden) return
    const visible = el => el.getBoundingClientRect().width > 0
    const login = [...document.querySelectorAll('button,[role=button]')].some(el =>
      visible(el) && /^(登录|登录豆包|登录后使用|登录\s*\/\s*注册)$/.test(el.innerText.trim()))
    const editor = [...document.querySelectorAll('textarea[data-testid=chat_input_input],[data-testid=chat_input_input] [contenteditable=true]')].some(visible)
    const phase = relayVerification() ? 'verify' : login ? 'login' : editor ? 'ready' : ''
    if (!phase || (phase === reported && Date.now()-reportedAt<12000)) return
    const result = await chrome.runtime.sendMessage({action:'availability',phase,launch:location.hash==='#rinne-relay'}).catch(()=>null)
    if (result?.ok) { reported = phase; reportedAt = Date.now() }
  }
  setInterval(probe,2200)
  await probe()
})()

// A document can only resume its own last completed turn.
;(async () => {
  if (location.pathname !== '/chat/') return
  const send = data => chrome.runtime.sendMessage(data).catch(() => null)
  const wait = ms => new Promise(r => setTimeout(r,ms))
  const visible = el => !!el?.getBoundingClientRect().width
  const all = selector => [...document.querySelectorAll(selector)].filter(visible)
  let wake, active, previous=location.hash==='#rinne-relay' ? 'launch' : null
  let url=location.href, count=0, tail
  const sameThread = () => location.href===url && all('[data-testid=send_message]').length===count &&
    all('[data-testid=receive_message]').length===count && (!count || all('[data-testid=receive_message]').at(-1)===tail)
  const editors = () => {
    const primary=all('textarea[data-testid=chat_input_input]')
    return primary.length ? primary : all('textarea,[contenteditable=true]')
  }
  const empty = () => {
    const fields=editors()
    return fields.length===1 && !(fields[0].value ?? fields[0].innerText).trim()
  }
  chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
    if(msg.action==='tick' && msg.taskId===active) wake?.()
    if(msg.action!=='continue') return
    if(active || !previous || msg.previous!==previous || !sameThread() || !empty()){
      respond({ok:false})
      return
    }
    previous=null
    respond({ok:true})
    void claim(msg.previous)
  })
  async function claim(prior){
    const job=await send({action:'claim',previous:prior,filesV1:typeof relayAttachFiles==='function'})
    if(!job?.taskId) return
    previous=null
    active=job.taskId
    try { await run(job) }
    finally { active=null; wake=undefined }
  }
  async function finish(taskId,text,answer){
    const address=location.href
    if(!(await send({action:'reply',taskId,content:text}))?.ok)return false
    url=address
    count=all('[data-testid=send_message]').length
    tail=answer
    previous=taskId
    return true
  }
  await claim()
  async function run(job){
    const {taskId,prompt} = job
    let phase = ''
    async function report(value) {
      if (phase === value) return
      if ((await send({action:'phase',taskId,phase:value}))?.ok) phase = value
    }
    // Worker polls can wake a throttled background tab. Never shorten a settling delay.
    const nextProbe = () => new Promise(resolve=>{
      const due=Date.now()+600
      const done=()=>{ clearTimeout(timer); wake=undefined; resolve() }
      const timer=setTimeout(done,600)
      wake=()=>{ if(Date.now()>=due) done() }
    })
    const valid = async () => {
      for(let i=0;i<4;i++){
        const result=await send({action:'check',taskId})
        if(!result?.retry)return result?.ok===true
        await nextProbe()
      }
      return false
    }
    const deadline = Date.now()+15*60*1000
    const oldPosts = new Set(all('[data-testid=send_message]'))
    const oldAnswers = new Set(all('[data-testid=receive_message]'))
    const clean = text => (text || '').replace(/[\s\u200b\ufeff]/gu,'')
    const matchesPost = node => {
      if (!node) return false
      const body = node.querySelector('[data-testid=message_content]') || node
      return [body.textContent,body.innerText].some(value=>clean(value)===clean(prompt))
    }
    const repeated = [...oldPosts].some(matchesPost)
    let missingSince = 0, sawPost = false
    let sent = false, last = '', since = 0, lastCheck = 0, sentAt = 0
    while (Date.now() < deadline) {
      await nextProbe()
      if (Date.now()-lastCheck>5000) {
        if (!await valid()) return
        lastCheck = Date.now()
      }
      if (relayVerification()) {
        missingSince = 0
        await report('verify')
        continue
      }
      if (phase==='verify') await report(sent ? (sawPost ? 'generating' : 'posting') : 'checking')
      if (sent && relaySendFailed()) {
        if ((await send({action:'sendFailed',taskId}))?.ok) return
        continue
      }
      if (all('[role=dialog]').length || all('button').some(el=>/^登录$/.test(el.innerText.trim()))) {
        missingSince = 0
        await report('login')
        continue
      }
      if (!sent) {
        if (!sameThread()) return report('blocked')
        if(job.model && modelLabel(modelButton())!==job.model){
          if(!modelButton())return report('mismatch')
          modelButton().click()
          await wait(550)
          const options=modelOptions().filter(el=>modelLabel(el)===job.model)
          if(options.length!==1)return report('mismatch')
          options[0].click()
          await wait(550)
          if(modelLabel(modelButton())!==job.model)return report('mismatch')
        }
        const inputs = editors()
        if (inputs.length!==1) { await report('blocked'); continue }
        const box = inputs[0]
        const normalize = text => text.trim().replace(/\r\n?/g,'\n').replace(/\u00a0/g,' ').replace(/\n+/g,'\n')
        const value = () => (box.value ?? box.innerText).trim().replaceAll('\r\n','\n')
        if (value()) return report('blocked')
    if(job.files?.length){
      await report('uploading')
      if(!await relayAttachFiles(job.files,box,valid,sameThread))return report('uploadFailed')
    }
        if (box.tagName==='TEXTAREA') {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,prompt)
          box.dispatchEvent(new Event('input',{bubbles:true}))
        } else {
          box.focus({preventScroll:true})
          document.execCommand('insertText',false,prompt)
        }
        // The editor can insert visual line breaks.
        // Reject any user edits, including whitespace-only edits, before clicking.
        let edited = false
        const onEdit = event => { if(event.isTrusted) edited = true }
        document.addEventListener('beforeinput',onEdit,true)
        const compact = text => text.replace(/[\s\u200b\ufeff]/gu,'')
        // Doubao adds another editable field after input. Only verify the original one.
        const sameDraft = () => {
          if (edited || !box.isConnected || !visible(box)) return false
          const current = value()
          if (normalize(current)===normalize(prompt)) return true
          return !!compact(prompt) && compact(current)===compact(prompt)
        }
        const findSend = () => {
          const exact = all('#flow-end-msg-send')
          return exact.length ? exact : all('#flow-end-msg-send,[data-testid="chat_input_send_button"],[data-testid="send_button"],button[aria-label="发送"],button[aria-label="发送消息"],[data-testid*=send][role=button]')
        }
        let button
        for(let i=0;i<10;i++){
          if (!sameThread()) break
          const candidates=findSend()
          if(sameDraft() && candidates.length===1 && !candidates[0].matches(':disabled,[aria-disabled=true]')){
            button=candidates[0]
            break
          }
          await nextProbe()
        }
        while (relayVerification()) {
          await report('verify')
          await nextProbe()
          if (!await valid()) return
        }
        if (button) {
          if (!await valid()) return
          if(job.model && modelLabel(modelButton())!==job.model)return report('mismatch')
          if (!sameDraft() || !button.isConnected || button.matches(':disabled,[aria-disabled=true]') ||
              !sameThread()) return report('blocked')
          document.removeEventListener('beforeinput',onEdit,true)
          button.click()
        } else {
          document.removeEventListener('beforeinput',onEdit,true)
          await report(sameDraft() ? 'sendPending' : 'draftChanged')
          // Resume collection only for a manually sent copy of this exact task.
          while(Date.now()<deadline && sameThread()){
            await nextProbe()
            if(Date.now()-lastCheck>5000){
              if(!await valid())return
              lastCheck=Date.now()
            }
          }
          const posted=all('[data-testid=send_message]')
          if(posted.length!==count+1 || normalize((posted[count].querySelector('[data-testid=message_content]') || posted[count]).innerText)!==normalize(prompt))return report('uncertain')
        }
        sent = true
        sentAt = Date.now()
        await report('posting')
        continue
      }
      const messages = all('[data-testid=send_message]')
      const answers = all('[data-testid=receive_message]')
      if (count && location.href!==url) return report('uncertain')
      const post = messages.at(-1)
      const answer = answers.at(-1)
      const intact = messages.length===count+1 && (!count || answers[count-1]===tail)
      const matched = post && !oldPosts.has(post) && (intact || (!repeated && matchesPost(post)))
      if (matched) sawPost = true
      if (!sawPost) {
        missingSince ||= Date.now()
        const elapsed = Date.now()-missingSince
        if (elapsed>=60000 && !all('[data-testid*=stop],button[aria-label*=停止]').length) {
          await report('receiptTimeout')
          if (phase==='receiptTimeout') return
        } else if (elapsed>=10000) await report('noReceipt')
        continue
      }
      missingSince = 0
      if (sawPost && phase!=='collecting') await report('generating')
      if (!matched || !answer || oldAnswers.has(answer)) continue
      if (!(post.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING)) continue
      const block = answer.closest('[data-testid=union_message]') || answer
      const text = (answer.querySelector('[data-testid=message_content]') || answer).innerText.trim()
      const busy = all('[data-testid*=stop],button[aria-label*=停止],[aria-busy=true]').length
      const finished = visible(block.querySelector('[data-testid=message_action_copy]'))
      if (busy || !text || !finished || text!==last) {
        last = text
        since = Date.now()
        if (text && Date.now()-sentAt>90000) await report('collecting')
        continue
      }
      if (Date.now()-since < 2500) continue
      if (await finish(taskId,text,answer)) return
      await wait(2000)
    }
  }
})()
