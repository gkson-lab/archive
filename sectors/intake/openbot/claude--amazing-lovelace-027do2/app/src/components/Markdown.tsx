// An answer, rendered from Markdown. Links open in the browser, [n] marks link to DeepSearch sources, code blocks get
// a copy button, and images in answers are never loaded on their own: a model (or a web page it read) could use an
// image address to send data out, so they show as links you choose to open.
import { isValidElement, memo, useMemo, useRef, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { cx, domain, linkCitations } from '../lib/format.ts';
import { openUrl } from '../lib/tauri.ts';
import type { Source } from '../lib/types.ts';
import { Glyph } from './icons.tsx';
import { useCopy } from './ui.tsx';

function CodeBlock({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, copy] = useCopy();
  const cls = isValidElement(children) ? String((children.props as { className?: string }).className ?? '') : '';
  const lang = /language-([\w+#.-]+)/.exec(cls)?.[1];
  return (
    <div className="not-prose overflow-hidden rounded-[14px] bg-surface shadow-[inset_0_0_0_1px_var(--line)]">
      <div className="flex h-9 items-center justify-between pl-4 pr-2 font-mono text-[11.5px] text-muted">
        <span>{lang ?? 'text'}</span>
        <button type="button" onClick={() => copy(ref.current?.innerText ?? '')} className="flex h-7 items-center gap-1.5 rounded-full px-2.5 transition-colors hover:bg-surface-2 hover:text-ink">
          <Glyph name={copied ? 'check' : 'copy'} size={13} />
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre ref={ref} className="overflow-x-auto px-4 pb-4 pt-0.5 font-mono text-[12.5px] leading-relaxed">
        {children}
      </pre>
    </div>
  );
}

const open = (href: string | undefined) => {
  if (href && /^(https?:|mailto:)/i.test(href)) void openUrl(href);
};

export const Markdown = memo(function Markdown({ text, sources, streaming, className }: { text: string; sources?: Source[]; streaming?: boolean; className?: string }) {
  const src = useMemo(() => linkCitations(text, sources?.length ? Math.max(...sources.map((s) => s.n)) : 0), [text, sources]);
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        if (href?.startsWith('#cite-')) {
          const n = Number(href.slice(6));
          const s = sources?.find((x) => x.n === n);
          return (
            <sup className="cite">
              <a
                href={s?.url ?? '#'}
                title={s ? `${s.title} · ${domain(s.url)}` : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  open(s?.url);
                }}
              >
                [{n}]
              </a>
            </sup>
          );
        }
        return (
          <a
            href={href}
            title={href}
            onClick={(e) => {
              e.preventDefault();
              open(href);
            }}
          >
            {children}
          </a>
        );
      },
      pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
      img: ({ src: url, alt }) => (
        <a
          href={typeof url === 'string' ? url : '#'}
          onClick={(e) => {
            e.preventDefault();
            open(typeof url === 'string' ? url : undefined);
          }}
          className="inline-flex items-center gap-1"
        >
          <Glyph name="image" size={14} />
          {alt || 'Image'}
        </a>
      ),
      table: ({ children }) => (
        <div className="overflow-x-auto">
          <table>{children}</table>
        </div>
      ),
    }),
    [sources],
  );
  return (
    <div className={cx('prose-ob', streaming && 'streaming', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: false }]]} components={components}>
        {src}
      </ReactMarkdown>
    </div>
  );
});
