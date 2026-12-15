import { Component, type ErrorInfo, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

function MarkdownBody({
  content,
  onError,
  activeSource = null,
  onSourceHover,
  onOpenSource,
}: {
  content: string;
  onError: (error: unknown) => void;
  activeSource?: number | null;
  onSourceHover?: (index: number | null) => void;
  onOpenSource?: (index: number) => void;
}) {
  const text = typeof content === "string" ? content : String(content ?? "");
  return (
    <ReactMarkdown
      skipHtml
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => {
          const citation = href?.match(/^#source-(\d+)$/);
          if (citation) {
            const index = Number(citation[1]);
            return (
              <button
                type="button"
                className={`citation${activeSource === index ? " is-active" : ""}`}
                aria-label={`Source ${index}`}
                onMouseEnter={() => onSourceHover?.(index)}
                onMouseLeave={() => onSourceHover?.(null)}
                onFocus={() => onSourceHover?.(index)}
                onBlur={() => onSourceHover?.(null)}
                onClick={() => onOpenSource?.(index)}
              >
                {children}
              </button>
            );
          }
          return (
            <a
              href={href}
              rel="noreferrer noopener"
              onClick={(event) => {
                event.preventDefault();
                if (href && /^https?:\/\//i.test(href))
                  void window.agentOS.openExternal(href).catch(onError);
              }}
            >
              {children}
            </a>
          );
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

class MarkdownErrorBoundary extends Component<
  { content: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("assistant markdown failed", error, info.componentStack);
  }

  componentDidUpdate(prevProps: { content: string }): void {
    if (prevProps.content !== this.props.content && this.state.failed)
      this.setState({ failed: false });
  }

  render() {
    if (this.state.failed) return <pre className="markdown-fallback">{this.props.content}</pre>;
    return this.props.children;
  }
}

export function AssistantMarkdown({
  content,
  onError,
  activeSource = null,
  onSourceHover,
  onOpenSource,
}: {
  content: string;
  onError: (error: unknown) => void;
  activeSource?: number | null;
  onSourceHover?: (index: number | null) => void;
  onOpenSource?: (index: number) => void;
}) {
  const text = typeof content === "string" ? content : String(content ?? "");
  return (
    <MarkdownErrorBoundary content={text}>
      <MarkdownBody
        content={text}
        onError={onError}
        activeSource={activeSource}
        onSourceHover={onSourceHover}
        onOpenSource={onOpenSource}
      />
    </MarkdownErrorBoundary>
  );
}

export default AssistantMarkdown;
