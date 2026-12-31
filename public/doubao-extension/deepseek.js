;(async () => {
  const send = data => chrome.runtime.sendMessage(data).catch(()=>null)
  const wait = ms => new Promise(r=>setTimeout(r,ms))
  const all = selector => [...document.querySelectorAll(selector)].filter(el=>el.getBoundingClientRect().width)
  const editor = () => all('textarea').find(el=>/DeepSeek/i.test(el.placeholder))
  const report = async () => {
    if (document.hidden) return
    const phase = relayVerification() ? 'verify' : /sign_in|sign_up/.test(location.pathname) ? 'login' : editor() ? 'ready' : ''
    if (phase) await send({action:'availability',phase,launch:location.hash==='#rinne-relay'})
  }
  setInterval(report,4000)
  void report()
  if (location.pathname !== '/') return
  let wake, active, previous=location.hash==='#rinne-relay' ? 'launch' : null
  let url=location.href, count=0, tail
  const sameThread = () => location.href===url && all('.ds-message').length===count && (!count || all('.ds-message').at(-1)===tail)
  const empty = () => editor() && !editor().value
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
    count=all('.ds-message').length
    tail=answer
    previous=taskId
    return true
  }
  await claim()
  async function run(job){
    const {taskId, prompt, thinking} = job
    let reported=''
    async function phase(value) {
      if(reported!==value && (await send({action:'phase',taskId,phase:value}))?.ok) reported=value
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
    const toggle = () => all('[aria-pressed]').find(el=>/^(深度思考|DeepThink)(\s*\(.*\))?$/i.test(el.innerText.trim()))
    const matches = () => thinking==='default' || (['on','off'].includes(thinking) &&
      toggle()?.getAttribute('aria-pressed')===String(thinking==='on'))
    async function waitForVerification(){
      while(relayVerification()){
        await phase('verify')
        await nextProbe()
        if(!await valid())return false
      }
      if(reported==='verify')await phase('checking')
      return true
    }
    for(let i=0;i<60 && !editor();i++){
      if(!await waitForVerification())return
      await wait(500)
    }
    if(!await waitForVerification())return
    const box = editor()
    if(!box || box.value || !sameThread()) return phase('blocked')
    if(!await valid())return
    if(!matches()){
      if(!toggle() || !['on','off'].includes(thinking))return phase('mismatch')
      toggle().click()
      await wait(600)
      if(!matches())return phase('mismatch')
    }
    if(job.files?.length){
      await phase('uploading')
      if(!await relayAttachFiles(job.files,box,valid,sameThread))return phase('uploadFailed')
    }
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,prompt)
    box.dispatchEvent(new Event('input',{bubbles:true}))
    await wait(600)
    if(!await waitForVerification())return
    const buttons=all('.ds-button--primary.ds-button--circle').filter(e=>!e.matches('.ds-button--disabled,:disabled,[aria-disabled=true]'))
    if(!await valid())return
    if(!matches())return phase('mismatch')
    if(buttons.length!==1 || !box.isConnected || box.value!==prompt.replaceAll('\r\n','\n') || !sameThread())return phase('blocked')
    const before = new Set(all('.ds-message'))
    const clean = s => (s || '').replace(/[\s\u200b\ufeff]/gu,'')
    const expected = clean(prompt)
    const matchesPrompt = node => !!node && !before.has(node) &&
      [node.textContent,node.innerText].some(value=>clean(value)===expected)
    const repeated = [...before].some(node=>clean(node.textContent)===expected)
    let posted = null, missingSince = 0, acknowledged = false
    buttons[0].click()
    await phase(relayVerification()?'verify':'posting')
    let last='', stable=0
    for(let i=0;i<1400;i++){
      await nextProbe()
      if(i%10===0 && !await valid())return
      if(relayVerification()){
        await phase('verify')
        stable=0
        missingSince=0
        continue
      }
      if(relaySendFailed()){
        if ((await send({action:'sendFailed',taskId}))?.ok) return
        continue
      }
      if(reported==='verify') await phase(acknowledged?'generating':'posting')
      const messages=all('.ds-message')
      if(count && location.href!==url)return phase('uncertain')
      // Virtualized history may remove earlier nodes. Anchor the new turn to the prompt,
      // or to the intact previous tail when the site visually collapses a long prompt.
      const intact = (!count || messages[count-1]===tail) && messages.length<=count+2
      const candidate = messages.at(-2)
      if(!posted || !messages.includes(posted)){
        const exact = !repeated && [candidate,messages.at(-1)].find(matchesPrompt)
        posted = exact || (intact && !before.has(messages[count]) ? messages[count] : null)
      }
      const answer=messages.at(-1)
      if(posted && !acknowledged){
        acknowledged=true
        await phase('generating')
      }
      if(!acknowledged){
        missingSince ||= Date.now()
        const elapsed=Date.now()-missingSince
        if(elapsed>=60000){
          await phase('receiptTimeout')
          if(reported==='receiptTimeout')return
        }else if(elapsed>=10000)await phase('noReceipt')
        continue
      }
      if(!posted || posted!==candidate || before.has(answer)){
        stable=0
        if(i>=75)await phase(posted===answer?'generating':'uncertain')
        continue
      }
      const blocks=[...answer.querySelectorAll('.ds-markdown')].filter(el=>el.getBoundingClientRect().width)
      const text=blocks.at(-1)?.innerText.trim()
      const controls=answer.parentElement.querySelectorAll('[role=button],button')
      const idle=all('.ds-button--primary.ds-button--circle.ds-button--disabled').length===1
      const toolbar=[...controls].some(el=>/复制|copy/i.test(el.getAttribute('aria-label') || el.title || ''))
      const busy=all('[aria-label*="停止"],[aria-label*="Stop"]').length || answer.matches('[aria-busy=true]')
      const complete=!busy && controls.length>=3 && (idle || toolbar)
      if(text && reported!=='collecting')await phase('collecting')
      stable=complete && text && text===last ? stable+1 : 0
      last=text
      if(stable>=4 && await finish(taskId,text,answer))return
      if(i===150 && !text)await phase('uncertain')
    }
  }
})()
