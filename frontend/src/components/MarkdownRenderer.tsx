import React from 'react';
import { ExternalLink, Copy, Check } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  const [copiedIdx, setCopiedIdx] = React.useState<number | null>(null);

  const handleCopy = (text: string, idx: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 2000);
  };

  const renderInline = (text: string): React.ReactNode[] => {
    const tokens: React.ReactNode[] = [];
    let key = 0;

    const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[([^\]]+)\]\(([^)]+)\)|https?:\/\/[^\s]+)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        tokens.push(text.substring(lastIndex, match.index));
      }

      const matchText = match[0];
      if (matchText.startsWith('`') && matchText.endsWith('`')) {
        const code = matchText.slice(1, -1);
        tokens.push(
          <code
            key={`inline-code-${key++}`}
            className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[12px] text-slate-900 select-all"
          >
            {code}
          </code>
        );
      } else if (matchText.startsWith('**') && matchText.endsWith('**')) {
        const bold = matchText.slice(2, -2);
        tokens.push(
          <strong key={`bold-${key++}`} className="font-semibold text-slate-900">
            {bold}
          </strong>
        );
      } else if (matchText.startsWith('*') && matchText.endsWith('*') && matchText.length > 2) {
        const italic = matchText.slice(1, -1);
        tokens.push(
          <em key={`italic-${key++}`} className="italic text-slate-600">
            {italic}
          </em>
        );
      } else if (matchText.startsWith('[') && matchText.includes('](')) {
        const linkMatch = /\[([^\]]+)\]\(([^)]+)\)/.exec(matchText);
        if (linkMatch) {
          const [, label, url] = linkMatch;
          tokens.push(
            <a
              key={`link-${key++}`}
              href={url}
              target="_blank"
              rel="noreferrer"
              className="text-blue-600 hover:text-purple-600 underline underline-offset-2 inline-flex items-center gap-0.5"
            >
              <span>{label}</span>
              <ExternalLink className="w-3 h-3 inline" />
            </a>
          );
        }
      } else if (matchText.startsWith('http')) {
        tokens.push(
          <a
            key={`raw-url-${key++}`}
            href={matchText}
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 hover:text-purple-600 underline underline-offset-2 break-all inline-flex items-center gap-0.5 font-mono text-[12px]"
          >
            <span>{matchText}</span>
            <ExternalLink className="w-3 h-3 inline" />
          </a>
        );
      }

      lastIndex = regex.lastIndex;
    }

    if (lastIndex < text.length) {
      tokens.push(text.substring(lastIndex));
    }

    return tokens.length > 0 ? tokens : [text];
  };

  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 1. Code Block ```
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      const fullCode = codeLines.join('\n');
      const curKey = blockKey++;
      elements.push(
        <div
          key={`code-block-${curKey}`}
          className="my-2.5 rounded-xl overflow-hidden border border-slate-200 bg-slate-50"
        >
          <div className="flex items-center justify-between px-3 py-1.5 bg-slate-100 border-b border-slate-200 text-[11px] text-slate-600 font-mono">
            <span>{lang || 'text'}</span>
            <button
              type="button"
              onClick={() => handleCopy(fullCode, curKey)}
              className="flex items-center gap-1 hover:text-slate-900 transition-colors"
              title="Copy code"
            >
              {copiedIdx === curKey ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span className="text-emerald-600 font-medium">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          <pre className="p-3 text-xs font-mono text-slate-900 overflow-x-auto whitespace-pre leading-relaxed">
            {fullCode}
          </pre>
        </div>
      );
      continue;
    }

    // 2. Markdown Table Detection
    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }

      if (tableLines.length >= 2) {
        const headerCells = tableLines[0]
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim());

        const rowLines = tableLines
          .slice(1)
          .filter((l) => !/^\|[\s:|-]+\|$/.test(l));
        const rows = rowLines.map((row) =>
          row
            .split('|')
            .slice(1, -1)
            .map((c) => c.trim())
        );

        elements.push(
          <div
            key={`table-${blockKey++}`}
            className="my-2.5 overflow-x-auto rounded-xl border border-slate-200 bg-white"
          >
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  {headerCells.map((h, hIdx) => (
                    <th
                      key={`th-${hIdx}`}
                      className="py-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-600"
                    >
                      {renderInline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-800">
                {rows.map((row, rIdx) => (
                  <tr key={`tr-${rIdx}`} className="hover:bg-slate-50/90 transition-colors">
                    {row.map((cell, cIdx) => (
                      <td key={`td-${rIdx}-${cIdx}`} className="py-2 px-3 text-xs text-slate-800">
                        {renderInline(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }
    }

    // 2.5. Blockquote (> ...)
    if (line.trim().startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i++;
      }
      elements.push(
        <blockquote
          key={`quote-${blockKey++}`}
          className="my-2 px-3.5 py-2.5 rounded-r-xl border-l-2 border-amber-400 bg-amber-50/80 text-xs text-slate-800 space-y-1 leading-relaxed"
        >
          {quoteLines.map((ql, qIdx) => (
            <div key={`ql-${qIdx}`}>{renderInline(ql)}</div>
          ))}
        </blockquote>
      );
      continue;
    }

    // 3. Headings
    if (line.startsWith('### ')) {
      elements.push(
        <h4 key={`h4-${blockKey++}`} className="text-[13px] font-semibold text-slate-900 mt-3 mb-1">
          {renderInline(line.slice(4))}
        </h4>
      );
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      elements.push(
        <h3 key={`h3-${blockKey++}`} className="text-sm font-semibold text-slate-900 mt-3.5 mb-1.5">
          {renderInline(line.slice(3))}
        </h3>
      );
      i++;
      continue;
    }
    if (line.startsWith('# ')) {
      elements.push(
        <h2 key={`h2-${blockKey++}`} className="text-[15px] font-semibold text-slate-900 mt-4 mb-2">
          {renderInline(line.slice(2))}
        </h2>
      );
      i++;
      continue;
    }

    // 4. Bullet lists
    if (line.trim().startsWith('* ') || line.trim().startsWith('- ')) {
      const listItems: string[] = [];
      while (i < lines.length && (lines[i].trim().startsWith('* ') || lines[i].trim().startsWith('- '))) {
        listItems.push(lines[i].trim().slice(2));
        i++;
      }
      elements.push(
        <ul key={`ul-${blockKey++}`} className="space-y-1.5 my-2 pl-1">
          {listItems.map((item, idx) => (
            <li key={`li-${idx}`} className="flex items-start gap-2 text-[13px] text-slate-800">
              <span className="w-1.5 h-1.5 rounded-full bg-purple-600 mt-2 shrink-0" />
              <div className="leading-relaxed">{renderInline(item)}</div>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // 5. Ordered lists (1. 2. 3.)
    if (/^\d+\.\s+/.test(line.trim())) {
      const orderedItems: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        orderedItems.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      elements.push(
        <ol key={`ol-${blockKey++}`} className="space-y-1.5 my-2 pl-1">
          {orderedItems.map((item, idx) => (
            <li key={`oli-${idx}`} className="flex items-start gap-2 text-[13px] text-slate-800">
              <span className="font-mono text-[11px] text-slate-500 mt-0.5 shrink-0 w-4">
                {idx + 1}.
              </span>
              <div className="leading-relaxed">{renderInline(item)}</div>
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // 6. Divider
    if (line.trim() === '---' || line.trim() === '***') {
      elements.push(<hr key={`hr-${blockKey++}`} className="my-3 border-slate-200" />);
      i++;
      continue;
    }

    // 7. Regular text / paragraph
    if (line.trim().length > 0) {
      elements.push(
        <p key={`p-${blockKey++}`} className="text-[13px] text-slate-800 leading-relaxed my-1">
          {renderInline(line)}
        </p>
      );
    } else {
      elements.push(<div key={`space-${blockKey++}`} className="h-1.5" />);
    }

    i++;
  }

  return <div className="space-y-0.5 text-slate-800 leading-normal">{elements}</div>;
};
