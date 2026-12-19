import type { ReactNode } from 'react';

const INLINE_PATTERN =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\)|@[A-Za-z0-9_.-]{3,32})/g;

const textKey = (prefix: string, index: number) => `${prefix}-t${index}`;

function renderInline(text: string, prefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;
  const pattern = new RegExp(INLINE_PATTERN.source, 'g');
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${prefix}-i${tokenIndex++}`;
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      nodes.push(
        <code className="md-inline-code" key={key}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      nodes.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*') && token.length >= 2) {
      nodes.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
    } else if (token.startsWith('[')) {
      const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      if (link) {
        nodes.push(
          <a className="md-link" href={link[2]} target="_blank" rel="noopener noreferrer" key={key}>
            {link[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('@')) {
      nodes.push(
        <span className="mention" key={key}>
          {token}
        </span>,
      );
    } else {
      nodes.push(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function MarkdownLines({ text, prefix }: { text: string; prefix: string }) {
  return (
    <>
      {text.split('\n').map((line, index) => {
        const key = `${prefix}-l${index}`;
        const heading = /^(#{1,3})\s+(.*)$/.exec(line);
        const unordered = /^[-*]\s+(.*)$/.exec(line);
        const ordered = /^(\d+)[.)]\s+(.*)$/.exec(line);
        const quote = /^>\s?(.*)$/.exec(line);
        if (heading) {
          return (
            <div className={`md-line md-heading md-heading-${heading[1].length}`} key={key}>
              {renderInline(heading[2], key)}
            </div>
          );
        }
        if (unordered) {
          return (
            <div className="md-line md-list-item" key={key}>
              <span className="md-marker">•</span>
              <span>{renderInline(unordered[1], key)}</span>
            </div>
          );
        }
        if (ordered) {
          return (
            <div className="md-line md-list-item" key={key}>
              <span className="md-marker">{ordered[1]}.</span>
              <span>{renderInline(ordered[2], key)}</span>
            </div>
          );
        }
        if (quote) {
          return (
            <div className="md-line md-quote" key={key}>
              {quote[1] ? renderInline(quote[1], key) : '\u00a0'}
            </div>
          );
        }
        return (
          <div className="md-line" key={key}>
            {line ? renderInline(line, key) : '\u00a0'}
          </div>
        );
      })}
    </>
  );
}

interface MessageTextProps {
  content: string;
  contentType?: string;
  idPrefix?: string;
}

/**
 * 轻量安全 Markdown：只生成 React 文本节点与白名单元素，绝不注入 HTML。
 * 支持换行、代码块、行内代码、粗体/斜体、http(s) 链接、标题、列表与引用。
 */
export function MessageText({ content, contentType, idPrefix = 'md' }: MessageTextProps) {
  if (contentType !== 'markdown') {
    return <span className="message-text">{renderInline(content, textKey(idPrefix, 0))}</span>;
  }

  const parts = content.split('```');
  return (
    <div className="message-text message-markdown">
      {parts.map((part, index) => {
        if (index % 2 === 1) {
          const lines = part.split('\n');
          const first = lines[0]?.trim() || '';
          const hasLanguage = lines.length > 1 && /^[A-Za-z0-9_+.-]{0,16}$/.test(first);
          const code = (hasLanguage ? lines.slice(1) : lines).join('\n').replace(/\n$/, '');
          return (
            <pre className="md-codeblock" key={`${idPrefix}-code-${index}`}>
              <code>{code}</code>
            </pre>
          );
        }
        return <MarkdownLines key={`${idPrefix}-part-${index}`} text={part} prefix={`${idPrefix}-p${index}`} />;
      })}
    </div>
  );
}
