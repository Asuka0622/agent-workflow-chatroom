import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopBadge,desktopBlock} from '../src/desktopCheck.js';

test('minimized window reports both restrictions without conflating them',()=>{
  const status = {desktop:'current',editor:'minimized'} as const;
  assert.match(desktopBlock(status,true),/最小化.*Win \+ Tab/);
  assert.match(desktopBlock(status,false),/最小化/);
  assert.doesNotMatch(desktopBlock(status,false),/Win/);
});

test('only a background editor on an allowed desktop is ready',()=>{
  assert.equal(desktopBlock({desktop:'other',editor:'work'},true),'');
  assert.equal(desktopBlock({desktop:'current',editor:'chat'},false),'');
  assert.match(desktopBlock({desktop:'current',editor:'work'},true),/跨桌面/);
  assert.match(desktopBlock({desktop:'other',editor:'draft'},true),/草稿/);
  assert.match(desktopBlock({desktop:'current',editor:'foreground'},false),/后台/);
  assert.match(desktopBlock({desktop:'unknown',editor:'none',error:'offline'},false),/offline/);
});

test('closed client shows launch instructions instead of guessing a desktop',()=>{
  assert.match(desktopBlock({desktop:'unknown',editor:'closed'},true),/启动豆包/);
  assert.doesNotMatch(desktopBlock({desktop:'unknown',editor:'closed'},false),/最小化/);
});

test('member indicator agrees with the send guard as the window changes',()=>{
  assert.equal(desktopBadge(undefined,true).dot,'standby');
  for(const editor of ['closed','minimized','work','draft','chat','foreground','none'] as const){
    for(const desktop of ['current','other','unknown'] as const){
      for(const only of [true,false]){
        const s={desktop,editor};
        assert.equal(desktopBadge(s,only).dot==='idle', !desktopBlock(s,only));
      }
    }
  }
  assert.equal(desktopBadge({desktop:'current',editor:'work'},true).label,'需移到另一桌面');
  assert.equal(desktopBadge({desktop:'current',editor:'minimized'},true).label,'已最小化');
  assert.equal(desktopBadge({desktop:'other',editor:'work',error:'timeout'},true).dot,'standby');
});

test('distinguishes a stopped server from a failed probe and recovers', async t=>{
  const {readDesktopStatus}=await import('../src/desktopCheck.js');
  let online=false, ready=false;
  t.mock.method(globalThis,'fetch',async (url:string)=>{
    if(!online) throw new TypeError('offline');
    if(url==='/api/health') return Response.json({ok:true});
    if(!ready) throw new Error('timeout');
    return Response.json({desktop:'unknown',editor:'closed'});
  });
  assert.match((await readDesktopStatus(false)).error || '', /start\.bat/);
  online=true;
  assert.match((await readDesktopStatus(false)).error || '', /聊天室已连接/);
  ready=true;
  assert.equal((await readDesktopStatus(false)).editor,'closed');
});
