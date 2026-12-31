// Optional Cloudflare Worker entry point. Never imported by the app or deployed by setup.
// Configure exactly one VPC Service to the same host's loopback HTTP port 18474.
type Env = {RINNE_GATEWAY:{fetch:(url:string,init:RequestInit)=>Promise<Response>}};
const only = (status:number) => new Response(null,{status,headers:{'Cache-Control':'no-store'}});
const bodyLimit=16*1024;
// A request may have no Content-Length. Never start the private request before verifying its full body.
async function taskBody(request:Request):Promise<Uint8Array<ArrayBuffer>|null>{
  const reader=request.body?.getReader();
  const bytes=new Uint8Array(bodyLimit);
  let used=0;
  if(reader)try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(value.byteLength>bodyLimit-used){void reader.cancel().catch(()=>{});return null}
      bytes.set(value,used);used+=value.byteLength;
    }
  }finally{reader.releaseLock()}
  return bytes.subarray(0,used);
}
const taskId=/^\/tasks\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default {
  async fetch(request:Request,env:Env):Promise<Response>{
    const {pathname,protocol}=new URL(request.url);
    const post=request.method==='POST'&&pathname==='/tasks';
    const get=request.method==='GET'&&(pathname==='/members'||taskId.test(pathname));
    if(protocol!=='https:'||/[?#]/.test(request.url)||(!post&&!get))return only(404);
    const bearer=request.headers.get('Authorization')??'';
    if(request.headers.has('Origin')||!/^Bearer (?:[A-Za-z0-9_-]{32}|[A-Za-z0-9_-]{43})$/.test(bearer))return only(403);
    // A receipt capability is read-only and is never forwarded to a task route.
    if(bearer.length===7+32&&pathname!=='/members')return only(403);
    if(post&&!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return only(415);
    if(post&&request.headers.has('Content-Encoding'))return only(415);
    if(post&&Number(request.headers.get('Content-Length'))>bodyLimit){
      void request.body?.cancel().catch(()=>{});
      return only(413);
    }
    // Pass only the gateway capability, never browser cookies, CF tokens or routing headers.
    const headers=new Headers({Authorization:bearer,'Cache-Control':'no-store'});
    if(post)headers.set('Content-Type','application/json');
    try {
      const body=post?await taskBody(request):undefined;
      if(body===null)return only(413);
      const res=await env.RINNE_GATEWAY.fetch('http://127.0.0.1:18474'+pathname,{
        method:request.method,headers,body,redirect:'manual',signal:request.signal,
      });
      if(res.status>=300&&res.status<400)return only(502);
      const output=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      const retry=res.headers.get('Retry-After');
      if(res.status===429&&retry&&/^\d{1,5}$/.test(retry))output.set('Retry-After',retry);
      if(!res.ok)return new Response(null,{status:res.status,headers:output});
      if(!res.headers.get('Content-Type')?.startsWith('application/json'))return only(502);
      output.set('Content-Type','application/json');
      return new Response(res.body,{status:res.status,headers:output});
    } catch {return only(502)}
  },
};
