import {tmpRoot,waitForRun} from './helpers.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {engine} from '../server/engine.js';
import {agentHub} from '../server/agentHub.js';
import {saveUploadedFile} from '../server/store.js';
import {binaryParts,portableText,archiveText} from '../server/portableFiles.js';
import {runProviderApi} from '../server/apiRunner.js';
import {DEFAULT_PROVIDERS} from '../shared/defaultProviders.js';
import {applySuggestedEdit} from '../server/applySuggestedEdit.js';
import {proposals,reviewChanges} from '../shared/editProposals.js';
const create=()=>engine.createAndStartRun({title:'attachment tests',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false});
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
function upload(room:string,name:string,data:Buffer){
  const {storedName,savedPath}=saveUploadedFile(room,name,data);
  return {id:'test-'+name,name,mimeType:'application/octet-stream',size:data.length,savedPath,url:'/api/runs/'+room+'/uploads/'+encodeURIComponent(storedName)};
}
test('same name uploads within one millisecond retain independent snapshots',t=>{
  const room=create().id;
  t.mock.method(Date,'now',()=>1780000000000);
  const a=upload(room,'same.txt',Buffer.from('a')),b=upload(room,'same.txt',Buffer.from('b'));
  assert.notEqual(a.savedPath,b.savedPath);
  assert.equal(fs.readFileSync(a.savedPath,'utf8'),'a');
});
test('API receives actual image and PDF bytes for all transports; foreign room rejected',async t=>{
  const run=create(),png=upload(run.id,'small.png',image);
  const files=binaryParts(run.id,[png,upload(run.id,'sample.pdf',Buffer.from('%PDF-1.4'))],true);
  assert.throws(()=>binaryParts(create().id,[png]),/重新上传/);
  assert.throws(()=>binaryParts(run.id,[{...png,savedPath:__filename}]),/重新上传/);
  let body='';
  t.mock.method(globalThis,'fetch',async (_url:string,opts:RequestInit)=>{
    body=String(opts.body);
    return Response.json({content:[{type:'text',text:'ok'}],choices:[{message:{content:'ok'}}],candidates:[{content:{parts:[{text:'ok'}]}}]});
  });
  for(const connectionType of ['openai_api','azure_openai','anthropic_api','gemini_api'] as const){
    body='';
    await runProviderApi({...DEFAULT_PROVIDERS[0],apiKey:'fixture',apiBaseUrl:'http://localhost/chat/completions',connectionType,model:'test'},'look',{files});
    assert.ok(body.includes(image.toString('base64')),connectionType);
    assert.ok(body.includes('application/pdf'),connectionType);
    assert.ok(!body.includes(png.savedPath));
  }
});
test('web agent receives workspace text and image, never the local path in its prompt',async t=>{
  const run=create(),id='doubao-web-demo';
  const a=agentHub.join({id,roomId:run.id,model:'测试',trigger:{type:'manual'}}).agent;
  const png=upload(run.id,'test.png',image);
  const file={...upload(run.id,'a.txt',Buffer.from('TEST42')),textContent:'TEST42',workspaceFile:'src/a.txt'};
  const seen:Parameters<typeof agentHub.dispatchTask>[]=[];
  t.mock.method(agentHub,'dispatchTask',async(...args:Parameters<typeof agentHub.dispatchTask>)=>{seen.push(args);return 'OK'});
  await engine.sendChatMessage(run.id,{content:'@'+a.name+' 读文件',targetProviderIds:[id],attachments:[file,png]});
  await waitForRun(()=>engine.getRun(run.id),r=>r.status==='idle',5000);
  assert.match(seen[0][1].prompt,/TEST42/);
  assert.match(seen[0][1].prompt,/workspace-edit/);
  assert.ok(!seen[0][1].prompt.includes(tmpRoot));
  assert.equal(seen[0][1].webFiles?.[0].name,'test.png');
  assert.ok(portableText([{...file,textContent:'x'.repeat(13000)}]).includes('12000'));
});
test('proposal requires the attached snapshot, exact preview, no stale edits or overlap',()=>{
  const run=create(),file='demo.ts',original='const a=1;\r\n';
  const target=path.join(tmpRoot,file);
  fs.writeFileSync(target,original);
  const ref={...upload(run.id,file,Buffer.from(original)),workspaceFile:file};
  const block={file,before:'a=1',after:'a=2'};
  const content=['```workspace-edit',JSON.stringify(block),'```'].join('\n');
  const msg={senderId:'test',senderName:'test',createdAt:'',status:'done' as const,accentColor:'#fff',logs:[]};
  run.messages.push({...msg,id:'u',role:'user',content:'change',attachments:[ref]},{...msg,id:'a',role:'assistant',replyTo:'u',content});
  const preview=JSON.stringify(proposals(content));
  assert.throws(()=>applySuggestedEdit(run,'a',file,'[]'),/预览/);
  assert.throws(()=>applySuggestedEdit(run,'a','other.ts',preview),/只能/);
  assert.throws(()=>reviewChanges(original,[block,block]),/重叠/);
  assert.throws(()=>reviewChanges(original+original,[block]),/唯一/);
  applySuggestedEdit(run,'a',file,preview);
  assert.equal(fs.readFileSync(target,'utf8'),'const a=2;\r\n');
  assert.throws(()=>applySuggestedEdit(run,'a',file,preview),/已变化/);
});
test('archive text is bounded and excludes binary/private entries',async()=>{
  const data=Buffer.from('UEsDBBQAAAAIAIKUn12eKNhiIAAAACIAAAARAAAAd29yZC9kb2N1bWVudC54bWyzKbcqsLMptyqxe7Jj7bNp7c/WLn42rd1GHyQCIgvsAFBLAwQUAAAACACClJ9dRiw7gw4AAAAMAAAACwAAAHNyYy90ZXN0LnRzy0jNyclXKE7MLchJBQBQSwMEFAAAAAgAgpSfXcs/Q+0JAAAABwAAAAgAAAAuZW52LnR4dAsI8gxzDHEFAFBLAwQUAAAACACClJ9dyz9D7QkAAAAHAAAACwAAAHByaXZhdGUuYmluCwjyDHMMcQUAUEsBAhQAFAAAAAgAgpSfXZ4o2GIgAAAAIgAAABEAAAAAAAAAAAAAAIABAAAAAHdvcmQvZG9jdW1lbnQueG1sUEsBAhQAFAAAAAgAgpSfXUYsO4MOAAAADAAAAAsAAAAAAAAAAAAAAIABTwAAAHNyYy90ZXN0LnRzUEsBAhQAFAAAAAgAgpSfXcs/Q+0JAAAABwAAAAgAAAAAAAAAAAAAAIABhgAAAC5lbnYudHh0UEsBAhQAFAAAAAgAgpSfXcs/Q+0JAAAABwAAAAsAAAAAAAAAAAAAAIABtQAAAHByaXZhdGUuYmluUEsFBgAAAAAEAAQA5wAAAOcAAAAAAA==','base64');
  assert.match(await archiveText('file.docx',data)||'',/中文正文/);
  const text=await archiveText('file.zip',data)||'';
  assert.match(text,/hello sample/);
  assert.doesNotMatch(text,/PRIVATE/);
  assert.equal(await archiveText('broken.docx',Buffer.from('bad')),undefined);
});

import {applySuggestedEdits} from '../server/applySuggestedEdit.js';
import {searchWorkspace,centeredText} from '../server/workspaceSearch.js';

test('batch rejects stale snapshots before changing any file',()=>{
  const run=create();
  const edits=['alpha.ts','beta.ts'].map(file=>({file,before:'old',after:'new'}));
  const refs=edits.map(({file})=>{
    fs.writeFileSync(path.join(tmpRoot,file),'old');
    return {...upload(run.id,file,Buffer.from('old')),workspaceFile:file};
  });
  const content=edits.map(e=>['```workspace-edit',JSON.stringify(e),'```'].join('\n')).join('\n');
  const msg={senderId:'test',senderName:'test',createdAt:'',status:'done' as const,accentColor:'#fff',logs:[]};
  run.messages.push({...msg,id:'u',role:'user',content:'change',attachments:refs},{...msg,id:'a',role:'assistant',replyTo:'u',content});
  const changes=edits.map(e=>({file:e.file,preview:JSON.stringify([e])}));
  fs.writeFileSync(path.join(tmpRoot,'beta.ts'),'alt');
  assert.throws(()=>applySuggestedEdits(run,'a',changes),/已变化/);
  assert.equal(fs.readFileSync(path.join(tmpRoot,'alpha.ts'),'utf8'),'old');
  fs.writeFileSync(path.join(tmpRoot,'beta.ts'),'old');
  assert.throws(()=>applySuggestedEdits(run,'a',[changes[0],changes[0]]),/重复/);
  applySuggestedEdits(run,'a',changes);
  for(const {file} of edits)assert.equal(fs.readFileSync(path.join(tmpRoot,file),'utf8'),'new');
});

test('search returns line and nearby excerpt, excluding hidden and dependency files',async()=>{
  const dir=fs.mkdtempSync(path.join(tmpRoot,'find-'));
  const body='abc\n'.repeat(12001)+'MyToken()';
  fs.mkdirSync(path.join(dir,'node_modules'));
  for(const file of ['demo.ts','node_modules/test.ts','.secret.ts','credentials.json'])
    fs.writeFileSync(path.join(dir,file),body);
  const result=await searchWorkspace(dir,'mytoken',new Set(['node_modules']),()=>false);
  assert.equal(result.files.length,1);
  assert.equal(result.files[0].line,12002);
  assert.match(centeredText(body,'mytoken'),/MyToken/);
  assert.throws(()=>centeredText(body,'missing'),/已变化/);
});
