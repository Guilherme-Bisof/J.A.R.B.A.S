import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownViewerProps {
  content: string;
  onWikiLinkClick?: (targetTitle: string) => void;
  className?: string;
}

/**
 * Converte [[Titulo]] ou [[Titulo|Alias]] em links Markdown reconheciveis
 * usando o esquema interno `wikilink://...` (sem tocar em blocos de codigo).
 */
function preprocessWikiLinks(markdown: string): string {
  if (!markdown) return "";
  // Evita substituir dentro de blocos de codigo cercados por ```
  const parts = markdown.split(/(```[\s\S]*?```)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // bloco de codigo
      return part.replace(/\[\[([^\[\]]+)\]\]/g, (_match, inner: string) => {
        const [rawTarget, rawAlias] = inner.split("|");
        const target = rawTarget.split("#")[0].trim();
        const label = (rawAlias || rawTarget).trim();
        if (!target) return _match;
        return `[${label}](wikilink://${encodeURIComponent(target)})`;
      });
    })
    .join("");
}

export default function MarkdownViewer({
  content,
  onWikiLinkClick,
  className = "",
}: MarkdownViewerProps) {
  const processed = preprocessWikiLinks(content);

  return (
    <div className={`text-sm text-j-text leading-relaxed space-y-3 ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => (url.startsWith("wikilink://") ? url : url)}
        components={{
          h1: ({ children }) => (
            <h1 className="text-xl font-bold text-white border-b border-j-border pb-1.5 mt-4 first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-base font-bold text-white mt-4 first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-sm font-semibold text-j-cyan mt-3 first:mt-0">
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p className="text-sm text-j-text leading-relaxed">{children}</p>
          ),
          ul: ({ children }) => (
            <ul className="list-disc pl-5 space-y-1 text-j-text">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 space-y-1 text-j-text">{children}</ol>
          ),
          li: ({ children }) => (
            <li className="leading-relaxed">{children}</li>
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-j-cyan/50 bg-j-hover/60 pl-3 py-1.5 pr-2 rounded-r-lg text-j-muted italic">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="border-j-border my-4" />,
          table: ({ children }) => (
            <div className="overflow-x-auto my-3">
              <table className="w-full text-xs border-collapse border border-j-border rounded-lg">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-j-surface text-white">{children}</thead>
          ),
          th: ({ children }) => (
            <th className="border border-j-border px-3 py-2 text-left font-semibold">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border border-j-border px-3 py-1.5 text-j-text">
              {children}
            </td>
          ),
          code: ({ className: codeClass, children }) => {
            const isBlock = Boolean(codeClass);
            if (isBlock) {
              return (
                <code className="block bg-j-bg border border-j-border rounded-lg p-3 text-xs font-mono text-j-cyan overflow-x-auto">
                  {children}
                </code>
              );
            }
            return (
              <code className="bg-j-hover border border-j-border px-1.5 py-0.5 rounded text-xs font-mono text-j-purpleBright">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <pre className="my-2 overflow-x-auto">{children}</pre>,
          a: ({ href, children }) => {
            if (href?.startsWith("wikilink://")) {
              const targetTitle = decodeURIComponent(href.replace("wikilink://", ""));
              return (
                <button
                  type="button"
                  onClick={() => onWikiLinkClick?.(targetTitle)}
                  className="inline-flex items-center px-1.5 py-0.5 rounded bg-j-purple/15 text-j-purpleBright border border-j-purple/40 hover:bg-j-purple/25 text-xs font-medium transition-colors align-baseline"
                  title={`Abrir [[${targetTitle}]]`}
                >
                  {children}
                </button>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-j-cyan hover:underline"
              >
                {children}
              </a>
            );
          },
          input: ({ checked, ...props }) => (
            <input
              type="checkbox"
              checked={checked}
              readOnly
              className="mr-1.5 accent-j-cyan align-middle"
              {...props}
            />
          ),
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}
