import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import type {WorkflowRun} from '../shared/types.js';
import {roomCopy} from './portableFiles.js';
import {proposals,reviewChanges} from '../shared/editProposals.js';

function prepareEdit(run:WorkflowRun,messageId:string,file:string,preview:string){
  const msg=run.messages.find(m=>m.id===messageId&&m.role==='assistant'&&m.status==='done'&&!m.retracted);
  const ref=msg&&run.messages.find(m=>m.id===msg.replyTo&&m.role==='user'&&!m.retracted)
    ?.attachments?.find(a=>a.workspaceFile===file);
  if(!msg||!ref||!run.repoPath||!file||file.split('/').some(p=>!p||p.startsWith('.')||/[\\:\x00-\x1f]/.test(p)))
    throw Error('只能应用到这条消息引用的工作区文件');
  const items=proposals(msg.content).filter(e=>e.file===file);
  if(!items.length||JSON.stringify(items)!==preview)throw Error('建议已变化，请重新预览');
  const root=fs.realpathSync(run.repoPath);
  const target=path.resolve(root,file);
  if(path.relative(root,target).split(path.sep).join('/')!==file || fs.realpathSync(target)!==target ||
    !fs.lstatSync(target).isFile()||fs.statSync(target).nlink!==1||ref.size>1024*1024||fs.statSync(target).size!==ref.size)
    throw Error('文件已变化或不支持直接修改，请重新引用');
  const snapshot=fs.readFileSync(roomCopy(run.id,ref));
  const original=snapshot.toString('utf8');
  if(!Buffer.from(original).equals(snapshot)||original.includes('\0')||!snapshot.equals(fs.readFileSync(target)))
    throw Error('工作区内容已变化或文件不是 UTF-8 文本，未写入');
  const next=reviewChanges(original,items);
  if(next.includes('\0'))throw Error('不能写入二进制内容');
  return {target,next,snapshot};
}

export function applySuggestedEdit(run:WorkflowRun,messageId:string,file:string,preview:string){
  applySuggestedEdits(run,messageId,[{file,preview}]);
}

function writeVersion(target:string,expected:Buffer,next:Buffer){
  const temp=path.join(path.dirname(target),'.relay-'+randomUUID()+'.tmp');
  const fd=fs.openSync(temp,'wx',fs.statSync(target).mode&0o777);
  try{
    try{fs.writeFileSync(fd,next);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    if(fs.realpathSync(target)!==target||!fs.readFileSync(target).equals(expected))throw Error('文件已变化');
    fs.renameSync(temp,target);
  }finally{
    if(fs.existsSync(temp))fs.unlinkSync(temp);
  }
}

export function applySuggestedEdits(run:WorkflowRun,messageId:string,changes:{file:string;preview:string}[]){
  if(!Array.isArray(changes)||!changes.length||changes.length>20||
    changes.some(c=>typeof c?.file!=='string'||typeof c.preview!=='string'))
    throw Error('修改列表无效');
  const plan=changes.map(c=>prepareEdit(run,messageId,c.file,c.preview));
  if(new Set(plan.map(p=>p.target.toLowerCase())).size!==plan.length)throw Error('同一文件不能重复写入');
  const written:typeof plan=[];
  try{
    for(const item of plan){
      if(!fs.readFileSync(item.target).equals(item.snapshot))throw Error('文件已变化');
      writeVersion(item.target,item.snapshot,Buffer.from(item.next));
      written.push(item);
    }
  }catch(error){
    const failures:string[]=[];
    for(const item of written.reverse()){
      try{
        if(!fs.readFileSync(item.target).equals(Buffer.from(item.next)))throw Error();
        writeVersion(item.target,Buffer.from(item.next),item.snapshot);
      }catch{failures.push(path.relative(run.repoPath,item.target))}
    }
    if(failures.length)throw Error('写入中断，请检查未能还原的文件：'+failures.join('、'));
    throw error;
  }
}
