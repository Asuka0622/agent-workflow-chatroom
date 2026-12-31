import { relevance } from './replyRanker.js';

// Rank whole source sentences. No generation, no external calls.
function keySentences(lines:string[],limit:number){
  const seen=new Set<string>();
  const choices:{text:string;score:number;index:number}[]=[];
  for(const line of lines){
    for(const text of line.split(/(?<=[。！？!?])\s*|(?<=\.)\s+/u)){
      if(!text || seen.has(text) || text.length>limit)continue;
      seen.add(text);
      const score=relevance(text);
      if(score<45)continue;
      // Keep blockers and outstanding actions visible alongside successful steps.
      const urgent=/未发送|未提交|失败|无法|尚未|未通过|风险|不要|不能|阻塞|请确认|需要你|请先|请重新|blocked|failed|not sent|please confirm/i.test(text);
      choices.push({text,score:score+(urgent?500:0),index:choices.length});
    }
  }
  const selected:typeof choices=[];
  let remaining=limit;
  for(const entry of choices.sort((a,b)=>b.score-a.score||b.index-a.index)){
    if(entry.text.length>remaining || selected.some(s=>s.text.includes(entry.text)||entry.text.includes(s.text)))continue;
    selected.push(entry);
    remaining-=entry.text.length+1;
    if(selected.length===3)break;
  }
  return selected.sort((a,b)=>a.index-b.index).map(x=>x.text).join('\n');
}

export interface ReplyBrief {
  /** True when the reply is long or structured enough to benefit from a concise chatroom card */
  shouldCollapse: boolean;
  /** Clean 2-3 line natural-language preview suitable for a chatroom bubble */
  summary: string;
  /** Up to 3 top section headings extracted from Markdown */
  headings: string[];
  /** Number of fenced code blocks */
  codeBlocks: number;
  /** Whether the reply contains a Markdown table */
  hasTable: boolean;
  /** Character count of trimmed content */
  charCount: number;
}

const stripInlineMarkdown = (line: string): string =>
  line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s?/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();

const isTableRow = (line: string): boolean => {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.includes('|');
};

const isTableSeparator = (line: string): boolean =>
  /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line.trim());

/**
 * Extracts a concise, chatroom-friendly summary from a Markdown AI reply
 * so long responses appear compactly like a real group chat until expanded.
 */
export function extractReplyBrief(raw: string, rank = true): ReplyBrief {
  const content = (raw || '').trim();
  const charCount = content.length;
  if (!content) {
    return {
      shouldCollapse: false,
      summary: '',
      headings: [],
      codeBlocks: 0,
      hasTable: false,
      charCount: 0,
    };
  }

  const lines = content.split(/\r?\n/);
  let inCode = false;
  let codeBlocks = 0;
  let firstCodeLang = '';
  let firstCodeLines = 0;
  let hasTable = false;
  const headings: string[] = [];
  const proseLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^```/.test(trimmed)) {
      if (!inCode) {
        inCode = true;
        codeBlocks += 1;
        if (codeBlocks === 1) {
          firstCodeLang = trimmed.slice(3).trim().split(/\s+/)[0] || '';
        }
      } else {
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      if (codeBlocks === 1) firstCodeLines += 1;
      continue;
    }
    if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) continue;

    if (isTableSeparator(trimmed)) {
      hasTable = true;
      continue;
    }
    if (isTableRow(trimmed)) {
      hasTable = true;
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const cleanHeading = stripInlineMarkdown(headingMatch[1]);
      if (cleanHeading && headings.length < 4) {
        headings.push(cleanHeading.slice(0, 28));
      }
      if (proseLines.length === 0 && cleanHeading) {
        proseLines.push(cleanHeading);
      }
      continue;
    }

    const clean = stripInlineMarkdown(trimmed);
    if (clean) {
      proseLines.push(clean);
    }
  }

  // Build concise summary (up to ~140 chars across 1-3 meaningful sentences/lines)
  const MAX_SUMMARY = 140;
  let summary = '';
  for (const piece of proseLines) {
    if (!summary) {
      summary = piece;
    } else if (summary.length < 95) {
      const sep = /[。！？.!?：:；;]$/.test(summary) ? ' ' : ' · ';
      summary = `${summary}${sep}${piece}`;
    } else {
      break;
    }
    if (summary.length >= MAX_SUMMARY) break;
  }

  if (!summary && codeBlocks > 0) {
    summary = firstCodeLang
      ? `包含 ${codeBlocks} 段 ${firstCodeLang} 代码${firstCodeLines > 0 ? `（约 ${firstCodeLines} 行）` : ''}，点击展开查看完整内容。`
      : `包含 ${codeBlocks} 段代码片段，点击展开查看完整内容。`;
  } else if (!summary && hasTable) {
    summary = '包含结构化表格内容，点击展开查看完整详情。';
  }

  if (summary.length > MAX_SUMMARY) {
    summary = `${summary.slice(0, MAX_SUMMARY - 1).trimEnd()}…`;
  }

  const nonEmptyLines = lines.filter((l) => l.trim().length > 0).length;
  const shouldCollapse =
    charCount > 180 ||
    nonEmptyLines > 4 ||
    codeBlocks > 0 ||
    hasTable ||
    headings.length >= 2;

  if(rank && shouldCollapse && charCount<=100000){
    summary=keySentences(proseLines,MAX_SUMMARY)||summary;
  }
  return {
    shouldCollapse,
    summary,
    headings: headings.slice(0, 3),
    codeBlocks,
    hasTable,
    charCount,
  };
}
