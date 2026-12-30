import React from 'react';
import { Check, Copy, WrapText, ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../i18n';

function CodeBlock({ language, code }: { language: string; code: string }) {
  const { tr } = useI18n();
  const [expanded, setExpanded] = React.useState(false);
  const block = React.useRef<HTMLDivElement>(null);
  const restoreLine = React.useRef<number | null>(null);
  function toggleCode() {
    const root = block.current;
    const feed = root?.closest<HTMLElement>('.studio-feed');
    const pre = root?.querySelector('pre');
    if (root && feed && pre) {
      const offset = feed.getBoundingClientRect().top - root.getBoundingClientRect().top;
      // Transfer the reading offset between the inner scroller and the chat feed.
      restoreLine.current = expanded ? Math.max(0, offset) : pre.scrollTop;
    }
    setExpanded(v => !v);
  }
  React.useLayoutEffect(() => {
    const offset = restoreLine.current;
    restoreLine.current = null;
    const root = block.current;
    const feed = root?.closest<HTMLElement>('.studio-feed');
    const pre = root?.querySelector('pre');
    if (!root || !feed || !pre || !offset) return;
    const top = root.getBoundingClientRect().top - feed.getBoundingClientRect().top;
    pre.scrollTop = expanded ? 0 : offset;
    feed.scrollTop += top + (expanded ? offset : 0);
  }, [expanded]);
  const lines = code.split('\n').length;
  const [wrap, setWrap] = React.useState(false);
  const [result, setResult] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  React.useEffect(() => {
    if (result === 'idle') return;
    const timer = window.setTimeout(() => setResult('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [result]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };
  return (
    <div className="reply-code" ref={block}>
      <div className="reply-code-tools">
        <span>{language || tr('代码', 'Code')}</span>
        {lines > 16 && <button type="button" aria-expanded={expanded} onClick={toggleCode}>
          {expanded ? tr('收起', 'Collapse') : tr('展开 ' + lines + ' 行', 'Show ' + lines + ' lines')}
        </button>}
        <button type="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          <WrapText size={14} />{tr('换行', 'Wrap')}
        </button>
        <button type="button" aria-live="polite" onClick={copy}>
          {result === 'copied' ? <Check size={14} /> : <Copy size={14} />}
          {result === 'failed' ? tr('复制失败', 'Failed') : result === 'copied' ? tr('已复制', 'Copied') : tr('复制代码', 'Copy code')}
        </button>
      </div>
      <pre style={lines > 16 && !expanded ? { maxHeight: 'min(36vh, 320px)' } : undefined} tabIndex={0} className={wrap ? 'wrap-code' : ''}><code>{code}</code></pre>
    </div>
  );
}

function renderInline(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(text.slice(last, match.index));
    }
    const token = match[0];
    if (token.startsWith('`')) {
      parts.push(<code key={key++}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('**')) {
      parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    }
    last = regex.lastIndex;
  }

  if (last < text.length) {
    parts.push(text.slice(last));
  }
  return parts;
}

function ReplyTable({ children, columns }: { children: React.ReactNode; columns: number }) {
  const { tr } = useI18n();
  const ref = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = React.useState(0);
  const measure = React.useCallback(() => {
    const el = ref.current;
    if (el) setEdges((el.scrollLeft > 1 ? 1 : 0) | (el.scrollWidth - el.clientWidth - el.scrollLeft > 1 ? 2 : 0));
  }, []);
  React.useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(el.querySelector('table')!);
    measure();
    return () => observer.disconnect();
  }, [measure]);
  const scroll = (dir: number) => {
    const el = ref.current!;
    const headers = Array.from(el.querySelectorAll('th'));
    const pinned = headers.length && getComputedStyle(headers[0]).position === 'sticky' ? headers[0].offsetWidth : 0;
    const step = Math.max(60, el.clientWidth - pinned);
    const limit = el.scrollWidth - el.clientWidth;
    const target = Math.max(0, Math.min(limit, el.scrollLeft + dir * step));
    // Align the next page to complete columns unless one column exceeds the viewport.
    const stops = [0, ...headers.slice(1).map(h => h.offsetLeft - pinned), limit]
      .filter(x => x >= 0 && x <= limit && dir * (x - el.scrollLeft) > 1 && Math.abs(x - el.scrollLeft) <= step + 1);
    const left = stops.length ? (dir > 0 ? Math.max(...stops) : Math.min(...stops)) : target;
    el.scrollTo({ left,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  return <div className="reply-table-frame">
    {edges !== 0 && <div className="reply-table-nav">
      <span>{tr('共 ' + columns + ' 列', columns + ' columns')}</span>
      <button type="button" disabled={!(edges & 1)} aria-label={tr('向左查看表格', 'Scroll table left')} onClick={() => scroll(-1)}><ChevronLeft size={16} /></button>
      <button type="button" disabled={!(edges & 2)} aria-label={tr('向右查看表格', 'Scroll table right')} onClick={() => scroll(1)}><ChevronRight size={16} /></button>
    </div>}
    <div ref={ref} className="reply-table" onScroll={measure} tabIndex={0} role="region" aria-label={tr('表格', 'Table')}>{children}</div>
  </div>;
}

export const MarkdownView: React.FC<{ content: string }> = ({ content }) => {
  const { tr } = useI18n();
  if (!content.trim()) {
    return <p style={{ color: '#94a3b8', fontSize: 13 }}>暂无产出内容。</p>;
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <CodeBlock key={key++} language={line.trim().slice(3).trim().split(/\s+/)[0]} code={codeLines.join('\n')} />,
      );
      continue;
    }

    // Markdown table
    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|/.test(lines[i + 1])
    ) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push(
        <ReplyTable key={key++} columns={headers.length}>
        <table>
          <thead>
            <tr>
              {headers.map((h, idx) => (
                <th scope="col" key={idx}>{renderInline(h)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => (
              <tr key={rIdx}>
                {row.map((cell, cIdx) => (
                  <td key={cIdx}>{renderInline(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        </ReplyTable>,
      );
      continue;
    }

    // Headings
    if (line.startsWith('#### ')) {
      blocks.push(<h4 key={key++}>{renderInline(line.slice(5))}</h4>);
      i++;
      continue;
    }
    if (line.startsWith('### ')) {
      blocks.push(<h3 key={key++}>{renderInline(line.slice(4))}</h3>);
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push(<h2 key={key++}>{renderInline(line.slice(3))}</h2>);
      i++;
      continue;
    }
    if (line.startsWith('# ')) {
      blocks.push(<h1 key={key++}>{renderInline(line.slice(2))}</h1>);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      blocks.push(<hr key={key++} style={{ border: 'none', borderTop: '1px solid #e2e8f0', margin: '12px 0' }} />);
      i++;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote key={key++}>{renderInline(qLines.join(' '))}</blockquote>,
      );
      continue;
    }

    // Unordered list / checklist
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={key++}>
          {items.map((item, idx) => {
            if (item.startsWith('[x] ') || item.startsWith('[X] ')) {
              return <li key={idx}>✅ {renderInline(item.slice(4))}</li>;
            }
            if (item.startsWith('[ ] ')) {
              return <li key={idx}>⬜ {renderInline(item.slice(4))}</li>;
            }
            return <li key={idx}>{renderInline(item)}</li>;
          })}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={key++} start={parseInt(line, 10)}>
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Paragraph
    blocks.push(<p key={key++}>{renderInline(line)}</p>);
    i++;
  }

  return <div className="md-view">{blocks}</div>;
};
