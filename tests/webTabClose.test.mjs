import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

for(const deep of [false,true])for(const pending of [false,true]){
  test((deep?'DeepSeek':'Doubao')+' close '+(pending?'busy':'idle')+' tab and reject stale ready events',async()=>{
    const home=deep?'https://chat.deepseek.com/':'https://www.doubao.com/chat/'
    const state={link:{key:'test',port:4310},ready:true,editor:1,...(pending?{job:{tab:2,taskId:'active',claimed:true}}:{page:{tab:2,previous:'done'}})}
    const sent=[]
    let remove,handle
    const noop=()=>{}
    const context={URL,AbortSignal,setInterval:noop,deepSeekSite:deep?true:undefined,
      fetch:async (url,options)=>{
        const msg=JSON.parse(options.body)
        sent.push(msg)
        return {ok:true,json:async()=>msg.action==='poll'?{taskId:state.job?.taskId}:{ok:true}}
      },
      chrome:{
        storage:{session:{get:async()=>({...state}),set:async values=>Object.assign(state,values),
          remove:async keys=>[keys].flat().forEach(key=>delete state[key])}},
        action:{setBadgeText:noop},alarms:{onAlarm:{addListener:noop},create:noop},
        tabs:{get:async()=>({url:home}),sendMessage:async()=>{},onCreated:{addListener:noop},onRemoved:{addListener:f=>remove=f}},
        runtime:{onMessage:{addListener:f=>handle=f}}
      }}
    runInNewContext(readFileSync('public/doubao-extension/worker.js','utf8'),context)
    const settle=()=>new Promise(resolve=>setImmediate(resolve))
    await settle()
    remove(9)
    await settle()
    assert.equal(state.ready,true)
    remove(2)
    await settle()
    assert.equal(state.ready,false)
    assert.equal(state.job,undefined)
    assert.equal(state.page,undefined)
    assert.deepEqual(sent.filter(m=>m.action==='closed'),[pending?{action:'closed',taskId:'active'}:{action:'closed'}])
    const ready=(id,launch)=>new Promise(resolve=>handle({action:'availability',phase:'ready',launch},{frameId:0,url:home,tab:{id,active:true}},resolve))
    await ready(1,false)
    assert.equal(state.ready,false)
    await ready(3,true)
    assert.equal(state.ready,true)
  })
}


for(const mode of ['minimized','hidden','focused','normal','stale','manual']){
  test('Doubao pending receipt in '+mode+' window',async()=>{
    const home='https://www.doubao.com/chat/'
    const state={link:{key:'test',port:4310},ready:true,job:{tab:2,taskId:'one',claimed:true,started:Date.now()}}
    const actions=[],sent=[]
    let handle
    const noop=()=>{}
    const context={URL,AbortSignal,setInterval:noop,autoConnect:mode==='manual'?undefined:true,
      fetch:async(url,options)=>{
        const msg=JSON.parse(options.body)
        sent.push(msg.action)
        if(msg.action==='check' && mode==='stale')return {ok:false,status:409}
        return {ok:true,json:async()=>msg.action==='poll'?{taskId:'one'}:{ok:true}}
      },
      chrome:{
        storage:{session:{get:async()=>({...state}),set:async values=>Object.assign(state,values)}},
        action:{setBadgeText:noop},alarms:{onAlarm:{addListener:noop},create:noop},
        windows:{get:async()=>({state:mode==='minimized'?'minimized':'normal',focused:mode==='focused'}),
          update:async(id,opts)=>actions.push(['window',id,opts.state,opts.focused])},
        tabs:{get:async()=>({url:home,active:['minimized','normal'].includes(mode),windowId:7}),
          update:async(id,opts)=>actions.push(['tab',id,opts.active]),
          sendMessage:async()=>{},onCreated:{addListener:noop},onRemoved:{addListener:noop}},
        runtime:{onMessage:{addListener:f=>handle=f}}
      }}
    runInNewContext(readFileSync('public/doubao-extension/worker.js','utf8'),context)
    await new Promise(resolve=>setImmediate(resolve))
    const phase=()=>new Promise(resolve=>handle({action:'phase',phase:'noReceipt',taskId:'one'},
      {frameId:0,url:home,tab:{id:2}},resolve))
    await phase()
    await phase()
    assert.deepEqual(actions,mode==='hidden'?[['tab',2,true]]:mode==='minimized'?[['window',7,'normal',false]]:[])
    assert.ok(!sent.includes('reply'))
  })
}
