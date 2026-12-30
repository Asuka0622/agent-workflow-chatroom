import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'

function page(text,{hidden=false,chat=false,frame=false}={}) {
  const el={textContent:text,childElementCount:0,closest:()=>chat,
    getBoundingClientRect:()=>({width:hidden?0:180,height:32})}
  const document={querySelectorAll:selector=>selector.startsWith('iframe')===frame?[el]:[]}
  const ctx={document,getComputedStyle:()=>({visibility:'visible'})}
  runInNewContext(readFileSync('public/doubao-extension/verification.js','utf8'),ctx)
  return ctx
}
test('visible human check and iframe, excluding chat text or hidden controls',()=>{
  const text='请完成真人验证后继续'
  assert.ok(page(text).relayVerification())
  assert.ok(page('请将元素拖拽至合适的位置').relayVerification())
  assert.ok(page('',{frame:true}).relayVerification())
  assert.ok(!page(text,{chat:true}).relayVerification())
  assert.ok(!page(text,{hidden:true}).relayVerification())
})
test('explicit send failure is distinct from an answer or verification',()=>{
  const text='消息未能发送，请稍后重试'
  assert.ok(page(text).relaySendFailed())
  assert.ok(!page(text,{chat:true}).relaySendFailed())
  assert.ok(!page(text).relayVerification())
})

test('Doubao waits for a posted message after clicking, never re-clicks, and accepts late receipts',async()=>{
  for(const delay of [Infinity,16000]){
    let now=100, clicks=0
    const phases=[]
    const el={getBoundingClientRect:()=>({width:100}),matches:()=>false,isConnected:true}
    const box={...el,innerText:'',focus(){}}
    const button={...el,click(){clicks++}}
    const posted={...el,compareDocumentPosition:()=>4}
    const answer={...el,innerText:'received',closest:()=>null,querySelector:()=>null}
    const document={
      hidden:true,addEventListener(){},removeEventListener(){},
      execCommand(_cmd,_ui,text){box.innerText=text},
      querySelectorAll(selector){
        if(selector==='textarea,[contenteditable=true]')return [box]
        if(selector==='#flow-end-msg-send')return [button]
        if(now>=delay && selector==='[data-testid=send_message]')return [posted]
        if(now>=delay && selector==='[data-testid=receive_message]')return [answer]
        return []
      }
    }
    const chrome={runtime:{onMessage:{addListener(){}},async sendMessage(m){
      if(m.action==='claim')return {prompt:'hello',taskId:'one'}
      if(m.action==='phase')phases.push(m.phase)
      return {ok:true}
    }}}
    runInNewContext(readFileSync('public/doubao-extension/content.js','utf8'),{
      chrome,document,location:{pathname:'/chat/',href:'/chat/'},Date:{now:()=>now},
      relayVerification:()=>false,relaySendFailed:()=>false,Node:{DOCUMENT_POSITION_FOLLOWING:4},
      setInterval(){},clearTimeout(){},setTimeout(fn,ms){now+=ms;queueMicrotask(fn)}
    })
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(clicks,1)
    assert.deepEqual(phases.slice(0,3),['posting','noReceipt',delay===Infinity?'receiptTimeout':'generating'])
    if(delay!==Infinity) assert.ok(!phases.includes('receiptTimeout'))
  }
})

test('DeepSeek recovers a virtualized turn only when the submitted prompt matches',async()=>{
  for(const match of [true,false]){
    let now=100, turns=0, messages=[], listener
    const replies=[]
    const el={getBoundingClientRect:()=>({width:100}),matches:()=>false,isConnected:true}
    class TextArea {set value(v){this.text=v}get value(){return this.text||''}}
    const box=Object.assign(new TextArea(),el,{placeholder:'DeepSeek',dispatchEvent(){}})
    const button={...el,click(){
      turns++
      const post={...el,textContent:turns===2&&!match?'unrelated':box.value}
      const answer={...el,querySelectorAll:()=>[{...el,innerText:'answer'+turns}],
        parentElement:{querySelectorAll:()=>Array(4).fill({getAttribute:()=>'Copy'})}}
      messages=[post,answer]
      box.value=''
    }}
    const document={hidden:true,querySelectorAll:s=>s==='textarea'?[box]:s==='.ds-message'?messages:
      s==='.ds-button--primary.ds-button--circle'?[button]:[]}
    const chrome={runtime:{onMessage:{addListener:f=>listener=f},async sendMessage(m){
      if(m.action==='claim')return {prompt:'hello'+turns,taskId:'t'+turns,thinking:'default'}
      if(m.action==='reply')replies.push(m.content)
      return {ok:true}
    }}}
    runInNewContext(readFileSync('public/doubao-extension/deepseek.js','utf8'),{
      chrome,document,HTMLTextAreaElement:TextArea,Event,location:{pathname:'/',href:'/'},Date:{now:()=>now},
      relayVerification:()=>false,relaySendFailed:()=>false,Node:{DOCUMENT_POSITION_FOLLOWING:4},
      setInterval(){},clearTimeout(){},setTimeout(fn,ms){now+=ms;queueMicrotask(fn)}
    })
    await new Promise(resolve=>setImmediate(resolve))
    listener({action:'continue',previous:'t0'},null,v=>assert.ok(v.ok))
    await new Promise(resolve=>setImmediate(resolve))
    assert.deepEqual(replies,match?['answer1','answer2']:['answer1'])
    assert.equal(turns,2)
  }
})
