import { ExternalLink, LinkedText } from "./components/ExternalLink.tsx";
import { Check, Copy } from "./design/icons/index.ts";
import { webUrl } from "./links.ts";
import {
  Component,
  createContext,
  useContext,
  type ErrorInfo,
  type ReactElement,
  type ReactNode,
  isValidElement,
  memo,
  useMemo,
  useState,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

function CodeFence({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="md-fence">
      <div className="md-fence-bar">
        <span>{language}</span>
        <button
          type="button"
          className="md-fence-copy"
          onClick={() => {
            void navigator.clipboard.writeText(code).then(
              () => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              },
              () => setCopied(false),
            );
          }}
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>
        <code>
          <LinkedText text={code} />
        </code>
      </pre>
    </div>
  );
}

function fenceFromPre(children: ReactNode): { language: string; code: string } | null {
  const nodes = Array.isArray(children) ? children : [children];
  const codeNode = nodes.find((node) => isValidElement(node)) as
    | ReactElement<{ className?: string; children?: ReactNode }>
    | undefined;
  if (!codeNode) return null;
  const className = codeNode.props.className ?? "";
  const language = /language-([\w+-]+)/.exec(className)?.[1] ?? "text";
  const code = String(codeNode.props.children ?? "").replace(/\n$/, "");
  return { language, code };
}

function MarkdownPre({ children }: { children?: ReactNode }) {
  const fence = fenceFromPre(children);
  if (!fence) return <pre>{children}</pre>;
  return <CodeFence language={fence.language} code={fence.code} />;
}

const InsideLink = createContext(false);

function MarkdownCode({ className, children }: { className?: string; children?: ReactNode }) {
  const insideLink = useContext(InsideLink);
  if (insideLink || typeof children !== "string") return <code className={className}>{children}</code>;
  return (
    <code className={className}>
      <LinkedText text={children} />
    </code>
  );
}

type MarkdownLinks = {
  onError: (error: unknown) => void;
  activeSource: number | null;
  onSourceHover?: (index: number | null) => void;
  onOpenSource?: (index: number) => void;
};

const LinkContext = createContext<MarkdownLinks>({ onError: () => {}, activeSource: null });

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const { onError, activeSource, onSourceHover, onOpenSource } = useContext(LinkContext);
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
  const url = webUrl(href);
  if (!url) return <span>{children}</span>;
  return (
    <ExternalLink url={url} onError={onError}>
      <InsideLink.Provider value={true}>{children}</InsideLink.Provider>
    </ExternalLink>
  );
}

// Stable component types keep links mounted, and memo skips reparsing unchanged text.
const remarkPlugins = [remarkGfm];
const markdownComponents: Components = { pre: MarkdownPre, code: MarkdownCode, a: MarkdownLink };

const ParsedMarkdown = memo(function ParsedMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown skipHtml remarkPlugins={remarkPlugins} components={markdownComponents}>
      {text}
    </ReactMarkdown>
  );
});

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
  const links = useMemo(
    () => ({ onError, activeSource, onSourceHover, onOpenSource }),
    [onError, activeSource, onSourceHover, onOpenSource],
  );
  return (
    <LinkContext.Provider value={links}>
      <ParsedMarkdown text={text} />
    </LinkContext.Provider>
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
    if (this.state.failed)
      return (
        <pre className="markdown-fallback">
          <LinkedText text={this.props.content} />
        </pre>
      );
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
