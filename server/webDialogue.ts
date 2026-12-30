import type { ChatMessage } from '../shared/types.js';

export const isWebMember = (id: string) => /^(doubao|deepseek)-web-/.test(id);

export function wantsWebDialogue(text: string) {
  if (/不要|不用|别|禁止|独立|分别|各自|不互|不需要|do not|don't|separately/i.test(text)) return false;
  return /说说话|聊聊天|互聊|互相(?:聊|讨论|对话|交流|说)|相互(?:聊|交流|讨论)|你(?:们)?[两俩](?:个)?(?:人|模型)?(?:一起)?(?:聊|讨论|对话|交流|辩论|(?:玩|来)?(?:一?个)?(?:成语|词语|诗词)?接龙)|轮流(?:发言|说|回答)|(?:chat|talk) (?:to|with) (?:each other|one another)/i.test(text);
}

// A web member sees only completed turns it participated in, including peers from that turn.
export function webHistory(messages: ChatMessage[], memberId: string): string {
  const parents = new Set(messages.filter(m=>m.role==='user' && !m.retracted && m.status==='done').map(m=>m.id));
  const participated = new Set(messages.filter(m=>m.role==='assistant' && m.senderId===memberId &&
    m.replyTo && parents.has(m.replyTo) && m.status==='done' && !m.retracted).map(m=>m.replyTo));
  const shared = new Set(messages.filter(m => m.publicRecipientIds?.includes(memberId)).map(m => m.id));
  const lines: string[] = [];
  let remaining=5000;
  for(let i=messages.length-1;i>=0 && lines.length<10 && remaining>80;i--){
    const m=messages[i];
    if(m.retracted || m.status!=='done' || !m.content.trim()) continue;
    if(m.role==='user' ? !participated.has(m.id) :
      !(m.role==='assistant' && m.replyTo && (isWebMember(m.senderId) || shared.has(m.replyTo)) && participated.has(m.replyTo)))continue;
    const line='【'+(m.role==='user'?'用户':m.senderName)+'】'+m.content;
    const limit=Math.min(remaining-2,1600);
    lines.unshift(line.length>limit ? line.slice(0,limit-6)+'…（节选）' : line);
    remaining-=lines[0].length+2;
  }
  return lines.join('\n\n');
}

// Resolve visibility from the original audience, even while a member's first reply is pending.
export function publicHistory(messages: ChatMessage[], memberId: string, currentId: string) {
  const audiences = new Map<string, string[]>();
  for (const m of messages) {
    if (m.role === 'user' && m.status === 'done' && !m.retracted && m.publicRecipientIds?.includes(memberId))
      audiences.set(m.id, m.publicRecipientIds);
  }
  const lines: string[] = [];
  const seen = new Set<string>();
  let remaining = 4000;
  for (let i = messages.length - 1; i >= 0 && remaining > 80 && lines.length < 10; i--) {
    const m = messages[i];
    if (m.id === currentId || m.status !== 'done' || m.retracted || !m.content.trim()) continue;
    if (m.role === 'user' ? !audiences.has(m.id) :
        !(m.role === 'assistant' && m.replyTo && audiences.get(m.replyTo)?.includes(m.senderId))) continue;
    const line = '【' + (m.role === 'user' ? '用户' : m.senderName) + '】' + m.content;
    const limit = Math.min(remaining - 2, 1600);
    // Keep the closing question visible in a long message.
    const tail = Math.min(400, Math.floor(limit / 2));
    lines.unshift(line.length > limit ? line.slice(0, limit - tail - 6) + '…（节选）' + line.slice(-tail) : line);
    remaining -= lines[0].length + 2;
    seen.add(m.id);
  }
  return { text: lines.join('\n\n'), seen };
}
