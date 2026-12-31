export type EditProposal={file:string;before:string;after:string};
export function proposals(text:string):EditProposal[]{
  const items:EditProposal[]=[];
  for(const match of text.matchAll(/^`{3}workspace-edit[ \t]*\r?\n([\s\S]*?)^`{3}[ \t]*\r?$/gm)){
    try{
      const {file,before,after}=JSON.parse(match[1]);
      if(typeof file==='string'&&typeof before==='string'&&typeof after==='string'&&before.trim()&&before!==after&&
        file.length<350&&before.length<=12000&&after.length<=40000&&!/[\0\r\n]/.test(file))items.push({file,before,after});
    }catch{/* Incomplete snippets remain readable as code. */}
  }
  return items.slice(0,20);
}
export function reviewChanges(original:string,items:EditProposal[]){
  const newline=original.includes('\r\n')?'\r\n':'\n';
  const normalize=(s:string)=>s.replace(/\r?\n/g,newline);
  const ranges=items.map(({before,after})=>{
    const needle=normalize(before);
    const start=original.indexOf(needle);
    if(start<0||original.lastIndexOf(needle)!==start)throw Error('找不到唯一匹配的原文，请让成员提供更完整的片段');
    return {start,end:start+needle.length,after:normalize(after)};
  }).sort((a,b)=>b.start-a.start);
  let next=original,limit=original.length;
  for(const r of ranges){
    if(r.end>limit)throw Error('建议修改的片段重叠，无法安全应用');
    next=next.slice(0,r.start)+r.after+next.slice(r.end);
    limit=r.start;
  }
  return next;
}
