export const probePrompt='请只回复 OK';

export function checkReply(output:string,start:number) {
  const latencyMs=Date.now()-start;
  const ok=/^ok[.!。！]?$/i.test(output.trim());
  return {ok,latencyMs,message:ok?'已收到 OK · '+(latencyMs/1000).toFixed(1)+' 秒':'未收到预期的 OK，请检查模型回复'};
}
export function requireReply(output:string) {
  if(!output.trim())throw new Error('模型没有返回正文，请检查模型或接口设置');
  return output;
}
