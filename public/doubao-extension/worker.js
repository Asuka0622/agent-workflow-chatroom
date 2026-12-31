const deep = typeof deepSeekSite !== 'undefined'
const home = deep ? 'https://chat.deepseek.com/' : 'https://www.doubao.com/chat/'
const origin = new URL(home).origin + '/'
const storage = chrome.storage.session
async function request(link, action, data = {}) {
  const res = await fetch('http://127.0.0.1:' + link.port + (deep ? '/api/deepseek/extension' : '/api/doubao/extension'), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    headers: {'Content-Type':'application/json', Authorization:'Bearer ' + link.key},
    body: JSON.stringify({action,...data})
  })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}
async function reset() {
  await storage.clear()
  await chrome.action.setBadgeText({text:''})
}
async function popup({action,code}) {
  const {link} = await storage.get('link')
  if (action === 'disconnect') {
    if (link) await request(link,'disconnect').catch(()=>{})
    await reset()
  } else if (action === 'pair' && !link) {
    const m = /^(\d{1,5})-([a-f0-9]{48})$/.exec(code)
    if (!m) return {message:'配对码格式不对，请重新复制'}
    const port = Number(m[1])
    const {key} = await request({port,key:m[2]},'pair')
    await storage.set({link:{port,key}})
    void poll()
  }
  const {link:current,warning,ready} = await storage.get(['link','warning','ready'])
  return {connected:!!current,message:current ? warning || (ready ? '可以发送，请在聊天室 @豆包。' : '请打开豆包并完成登录。') : '先登录豆包，再粘贴聊天室提供的一次性配对码。'}
}
// The paired worker can outlive the page. A live worker alone cannot answer.
async function pageClosed(id) {
  const {link,job,page,editor}=await storage.get(['link','job','page','editor'])
  if (!link || id!==(job?.tab ?? page?.tab ?? editor)) return
  await storage.set({closed:true,ready:false})
  await storage.remove(['job','page','editor','reopened'])
  await request(link,'closed',{taskId:job?.taskId}).catch(()=>{})
  await chrome.action.setBadgeText({text:''})
}
let lastCode
let polling = false
async function poll() {
  if (polling) return
  polling = true
  try {
    const {link,job,page,editor,closed} = await storage.get(['link','job','page','editor','closed'])
    if (!link) {
      if (typeof autoConnect !== 'undefined') {
        const {code} = await (await fetch(chrome.runtime.getURL('connect.json'),{cache:'no-store'})).json()
        if (code && code !== lastCode) {
          await popup({ action:'pair', code })
          lastCode = code
        }
      }
      return
    }
    const tracked=job?.tab ?? page?.tab ?? editor
    if (tracked!=null) {
      const tab=await chrome.tabs.get(tracked).catch(()=>null)
      if (!tab || (tab.status==='complete' && !tab.url?.startsWith(origin))) {
        await pageClosed(tracked)
        return
      }
    }
    const next = await request(link,'poll',{filesV1:true,pageAlive:tracked!=null && !closed,pageClosed:!!closed})
    if ((await storage.get('link')).link?.key !== link.key) return
    await storage.remove('warning')
    if (next.focus) {
      const tabs = await chrome.tabs.query({url:origin+'*'})
      const tab = closed ? null : tabs.find(t=>t.id===tracked) || tabs.find(t=>t.active) || tabs[0]
      const opened = tab ? await chrome.tabs.update(tab.id,{active:true}) : await chrome.tabs.create({url:home+'#rinne-relay',active:true})
      await chrome.windows.update(opened.windowId,{focused:true})
      await request(link,'focused',{id:next.focus})
      return
    }
    if (job && job.taskId !== next.taskId) {
      await storage.remove('job')
      await chrome.action.setBadgeText({text:''})
    }
    if (job?.claimed && next.taskId === job.taskId) {
      if (typeof autoConnect !== 'undefined' && job.started && Date.now()-job.started>25000 && !job.woken) {
        const tab=await chrome.tabs.get(job.tab).catch(()=>null)
        if (tab && !tab.active && tab.url?.startsWith(origin) && !(await chrome.windows.get(tab.windowId)).focused &&
            (await request(link,'check',{taskId:job.taskId})).ok) {
          await chrome.tabs.update(job.tab,{active:true})
          await storage.set({job:{...job,woken:true}})
        }
      }
      await chrome.tabs.sendMessage(job.tab,{action:'tick',taskId:job.taskId}).catch(()=>{})
      return
    }
    if (!next.prompt) return

    // Only resume the document which acknowledged our previous turn on this link.
    if (page && (page.initial || (page.model===next.model && page.thinking===next.thinking))) {
      await storage.remove('page')
      await storage.set({job:{...next,tab:page.tab,resume:page.previous}})
      const accepted=await chrome.tabs.sendMessage(page.tab,{action:'continue',previous:page.previous},{frameId:0}).catch(()=>null)
      if (accepted?.ok) return
      // A lost acknowledgement must never cause a second send.
      const current=await storage.get(['job','link'])
      if (current.link?.key!==link.key || current.job?.taskId!==next.taskId || current.job.claimed) return
    } else if (page) await storage.remove('page')
    const tab = await chrome.tabs.create({active:false,url:'about:blank'})
    await storage.set({job:{...next,tab:tab.id}})
    await chrome.tabs.update(tab.id,{url:home})
  } catch(e) {
    if (['401','410'].includes(e.message)) await reset()
    else await storage.set({warning:'聊天室暂时不可用，正在重连'})
  } finally { polling = false }
}
async function handle(msg,sender) {
  if (!sender.tab && sender.url === chrome.runtime.getURL('popup.html')) return popup(msg)
  if (sender.frameId !== 0 || !sender.url?.startsWith(origin)) return
  const {link,job} = await storage.get(['link','job'])
  if (msg.action === 'models' && link && sender.tab?.active) {
    const {page,editor,closed}=await storage.get(['page','editor','closed'])
    const tracked=job?.tab ?? page?.tab ?? editor
    if (!closed && tracked===sender.tab.id) return request(link,'models',{models:msg.models,current:msg.current})
    if (!closed && msg.models?.length) return request(link,'models',{models:msg.models})
    return
  }
  if (msg.action === 'availability' && link && sender.tab?.active && job?.tab !== sender.tab.id) {
    const {closed,page,editor,reopened}=await storage.get(['closed','page','editor','reopened'])
    if (job || (page && page.tab!==sender.tab.id) || (closed && !msg.launch && reopened!==sender.tab.id)) return
    if (!closed && !page && editor!=null && editor!==sender.tab.id && !msg.launch) return
    await request(link,'availability',{phase:msg.phase})
    await storage.set({editor:sender.tab.id,closed:false})
    await storage.set({ready:msg.phase==='ready'})
    if (typeof autoConnect!=='undefined' && msg.phase==='ready' && msg.launch && !job &&
        !(await storage.get('page')).page && sender.url.split('#')[0]===home) {
      await storage.set({page:{tab:sender.tab.id,previous:'launch',initial:true}})
    }
    return {ok:true}
  }
  if (!sender.url.startsWith(home)) return
  if (!link || !job || job.tab !== sender.tab?.id) return
  const taskId = job.taskId
  if (msg.action === 'claim') {
    if (job.claimed || job.resume!==msg.previous || (!job.resume && sender.tab.active) || (await request(link,'check',{taskId})).ok !== true) return
    await storage.set({job:{...job,claimed:true,started:Date.now()}})
    if (job.resume) await request(link,'phase',{taskId,phase:job.resume==='launch'?'usingHome':'resumed'}).catch(()=>{})
    let files
    if(job.fileCount){
      if(msg.filesV1===true)files=(await request(link,'files',{taskId}).catch(()=>null))?.files
      if(files?.length!==job.fileCount){
        await request(link,'phase',{phase:'uploadFailed',taskId})
        return
      }
    }
    return {taskId,prompt:job.prompt,thinking:job.thinking,model:job.model,files}
  }
  if (msg.taskId !== taskId || !job.claimed) return
  if (msg.action==='sendFailed') return request(link,'sendFailed',{taskId})
  if (msg.action === 'phase') {
    const result = await request(link,'phase',{taskId,phase:msg.phase})
    // Only a missing receipt can wake a hidden Doubao task. Never resend the draft.
    if (!deep && typeof autoConnect !== 'undefined' && msg.phase==='noReceipt' && result.ok && !job.woken) {
      try {
        const tab = await chrome.tabs.get(job.tab)
        const win = await chrome.windows.get(tab.windowId)
        if (tab.url?.startsWith(home) && !win.focused && (!tab.active || win.state==='minimized') &&
            (await request(link,'check',{taskId})).ok) {
          const current = await storage.get(['job','link'])
          if (current.link?.key===link.key && current.job?.taskId===taskId && !current.job.woken) {
            await storage.set({job:{...current.job,woken:true}})
            if (!tab.active) await chrome.tabs.update(job.tab,{active:true})
            if (win.state==='minimized') await chrome.windows.update(tab.windowId,{state:'normal',focused:false})
          }
        }
      } catch { /* Keep collecting the original result if the tab is unavailable. */ }
    }
    // The dedicated DeepSeek page may suspend streaming when hidden.
    // Select only this claimed task, once after sending, without requesting focus.
    if (deep && typeof autoConnect !== 'undefined' && msg.phase==='posting' && result.ok) {
      try {
        const tab = await chrome.tabs.get(job.tab)
        if (tab.url?.startsWith(origin) && (await storage.get('job')).job?.taskId===taskId) {
          const win = await chrome.windows.get(tab.windowId)
          if (!tab.active) await chrome.tabs.update(job.tab,{active:true})
          if (win.state==='minimized') await chrome.windows.update(tab.windowId,{state:'normal',focused:false})
        }
      } catch { /* Polling still checks the task if the window was closed. */ }
    }
    await chrome.action.setBadgeText({text:['posting','noReceipt','generating','collecting'].includes(msg.phase)?'…':'!'})
    return result
  }
  if (msg.action === 'check') {
    try { return await request(link,'check',{taskId}) }
    catch (err) { return {ok:false,retry:!['401','409','410'].includes(err.message)} }
  }
  if (msg.action !== 'reply') return
  const result = await request(link,'reply',{taskId,content:msg.content})
  const current=await storage.get(['job','link'])
  if (result.ok && current.link?.key===link.key && current.job?.taskId===taskId) {
    await storage.set({editor:job.tab,page:{tab:job.tab,previous:taskId,model:job.model,thinking:job.thinking}})
    await storage.remove('job')
  }
  await chrome.action.setBadgeText({text:''})
  return result
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  handle(msg,sender).then(respond).catch(()=>respond({message:'连接失败，请检查聊天室或重新获取配对码'}))
  return true
})
chrome.tabs.onCreated.addListener(async tab=>{
  if ((await storage.get('closed')).closed) await storage.set({reopened:tab.id})
})
chrome.tabs.onRemoved.addListener(id=>void pageClosed(id))
chrome.alarms.onAlarm.addListener(()=>void poll())
chrome.alarms.create('relay',{periodInMinutes:1})
setInterval(poll,2200)
void poll()
