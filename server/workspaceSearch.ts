import fs from 'node:fs/promises';
import path from 'node:path';

export function centeredText(text:string,term:string){
  const hit=text.toLowerCase().indexOf(term.toLowerCase());
  if(hit<0)throw Error('文件内容已变化，请重新搜索');
  if(text.length<=12000)return text;
  const start=Math.max(0,Math.min(hit-5400,text.length-11600));
  return '[匹配位置附近的摘录，非完整文件]\n'+text.slice(start,start+11600);
}

export async function searchWorkspace(root:string,query:string,skip:Set<string>,cancelled:()=>boolean){
  const files=[];
  const term=query.trim().toLowerCase();
  const queue=[{dir:root,depth:0}];
  let budget=16*1024*1024,checked=0,limited=false;
  if(!term||term.length>160)return {files:[],limited:false};
  scan:while(queue.length&&!cancelled()){
    const {dir,depth}=queue.shift()!;
    const entries=await fs.readdir(dir,{withFileTypes:true}).catch(()=>[]);
    for(const entry of entries){
      if(cancelled()||files.length>=80||++checked>6000||budget<=0){limited=true;break scan}
      const name=entry.name;
      if(name.startsWith('.')||entry.isSymbolicLink()||/password|credentials|secret|private[-_]?key/i.test(name))continue;
      const absPath=path.join(dir,name);
      if(entry.isDirectory()){
        if(!skip.has(name)){
          if(depth<8)queue.push({dir:absPath,depth:depth+1});
          else limited=true;
        }
        continue;
      }
      if(!entry.isFile()||!/\.(md|txt|json|ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|c|cpp|h|css|scss|html|xml|yaml|yml|toml|sql|csv|sh|ps1)$/i.test(name))continue;
      try{
        const {size,nlink}=await fs.stat(absPath);
        if(nlink!==1||size>1024*1024||size>budget){limited=true;continue}
        budget-=size;
        const text=await fs.readFile(absPath,'utf8');
        if(text.includes('\0'))continue;
        const hit=text.toLowerCase().indexOf(term);
        if(hit<0)continue;
        const line=text.slice(0,hit).split('\n').length;
        const snippet=text.slice(Math.max(text.lastIndexOf('\n',hit)+1,hit-40),hit+term.length+65).split('\n')[0].trim();
        files.push({absPath,name,size,relPath:path.relative(root,absPath).split(path.sep).join('/'),
          ext:path.extname(name).slice(1).toUpperCase(),line,snippet});
      }catch{limited=true}
    }
  }
  return {files,limited};
}
