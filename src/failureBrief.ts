import type {ChatMessage} from '../shared/types';

export function isNetworkBlock(text:string){
  return /request blocked before it reached Anthropic's API|the network this request came from isn't allowed/i.test(text);
}

export function failureBrief(text:string,en=false){
  const status=text.match(/(?:HTTP\s+|"api_error_status"\s*:\s*|API Error:\s*)([45]\d\d)\b/i)?.[1];
  const suffix=status?' (HTTP '+status+')':'';
  if(isNetworkBlock(text))return {
    label:en?'Network blocked':'网络受限',
    summary:(en?'The network was blocked before the request reached Anthropic.':'当前网络受限，请求未到达 Anthropic。')+suffix,
  };
  if(status==='403')return {label:en?'Access denied':'访问被拒',summary:(en?'Access denied. Check service permissions.':'服务拒绝访问，请检查访问权限。')+suffix};
  if(status==='401')return {label:en?'Auth failed':'认证失败',summary:(en?'Authentication failed. Check sign-in or API credentials.':'认证失败，请检查登录状态或 API 凭证。')+suffix};
  if(status==='429')return {label:en?'Rate limited':'请求受限',summary:(en?'Check the rate limit or remaining quota.':'请求受限，请检查调用频率和剩余额度。')+suffix};
  const first=text.split('\n',1)[0].trim();
  return {label:en?'Last call failed':'上次失败',summary:
    first.length<100 && first && !/[{}]/.test(first) && !status ? first :
      (en?'Reply failed. See details.':'回复失败，请查看详情。')+suffix};
}

export function latestFailures(messages:Pick<ChatMessage,'role'|'senderId'|'status'|'content'>[],en=false){
  const seen=new Set<string>(), failures=new Map<string,string>();
  for(let i=messages.length-1;i>=0;i--){
    const m=messages[i];
    if(m.role!=='assistant'||seen.has(m.senderId))continue;
    seen.add(m.senderId);
    if(m.status==='error'&&!m.content.startsWith('已取消等待'))
      failures.set(m.senderId,failureBrief(m.content,en).label);
  }
  return failures;
}
