import { type MouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, External } from "../design/icons/index.ts";
import { useHeightTween, usePresence, useRetained } from "../design/motion.ts";
import { linkLabel, openInBrowser, splitLinks } from "../links.ts";

type OnError = (error: unknown) => void;

const report: OnError = (error) => console.error("could not open link", error);

function open(url: string, onError: OnError = report) {
  openInBrowser(url).catch(onError);
}

function LinkMenu({
  url,
  x,
  y,
  closing,
  onClose,
  onError,
}: {
  url: string;
  x: number;
  y: number;
  closing: boolean;
  onClose: () => void;
  onError?: OnError;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (closing) return;
    ref.current?.querySelector("button")?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    document.addEventListener("scroll", onClose, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
      document.removeEventListener("scroll", onClose, true);
    };
  }, [onClose, closing]);

  const host = document.querySelector(".radix-themes") ?? document.body;
  return createPortal(
    <div
      ref={ref}
      className="link-menu"
      data-closing={closing ? "" : undefined}
      role="menu"
      aria-label="Link options"
      style={{
        left: Math.max(8, Math.min(x, window.innerWidth - 240)),
        top: Math.max(8, Math.min(y, window.innerHeight - 140)),
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <span className="link-menu-url" title={url}>
        {linkLabel(url, true)}
      </span>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          open(url, onError);
        }}
      >
        <External size={14} aria-hidden="true" />
        Open in browser
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          void navigator.clipboard?.writeText(url).catch(onError ?? report);
        }}
      >
        <Copy size={14} aria-hidden="true" />
        Copy link
      </button>
    </div>,
    host,
  );
}

export function ExternalLink({
  url,
  children,
  onError,
}: {
  url: string;
  children: ReactNode;
  onError?: OnError;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const presence = usePresence(menu !== null, 130);
  const at = useRetained(menu);

  return (
    <>
      <a
        className="external-link"
        href={url}
        title={`Open ${url} in browser`}
        rel="noreferrer noopener"
        onClick={(event) => {
          event.preventDefault();
          open(url, onError);
        }}
        onAuxClick={(event) => {
          if (event.button !== 1) return;
          event.preventDefault();
          open(url, onError);
        }}
        onContextMenu={(event: MouseEvent<HTMLAnchorElement>) => {
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          const keyboard = event.clientX === 0 && event.clientY === 0;
          setMenu(
            keyboard ? { x: box.left, y: box.bottom } : { x: event.clientX, y: event.clientY },
          );
        }}
      >
        {children}
      </a>
      {presence.mounted && at ? (
        <LinkMenu
          url={url}
          x={at.x}
          y={at.y}
          closing={presence.closing}
          onClose={close}
          onError={onError}
        />
      ) : null}
    </>
  );
}

/** Plain text with its web links made clickable. */
export function LinkedText({ text, onError }: { text: string; onError?: OnError }) {
  if (typeof text !== "string" || !/https?:\/\/|www\./i.test(text)) return <>{text}</>;
  return (
    <>
      {splitLinks(text).map((part, index) =>
        part.url ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: static text parts
          <ExternalLink key={index} url={part.url} onError={onError}>
            {part.text}
          </ExternalLink>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

const SHOWN_LINKS = 4;

/** Always-visible controls that open a message's links in the browser. */
export function LinkActions({ links, onError }: { links: readonly string[]; onError?: OnError }) {
  const [all, setAll] = useState(false);
  const list = useHeightTween(all);
  if (links.length === 0) return null;
  const shown = all ? links : links.slice(0, SHOWN_LINKS);
  const hosts = links.map((url) => linkLabel(url));
  return (
    <div className="link-actions" ref={list.ref}>
      {links.length > 1 ? <span className="link-actions-label">Open in browser</span> : null}
      {shown.map((url, index) => {
        const host = hosts[index] ?? linkLabel(url);
        const label = linkLabel(url, hosts.indexOf(host) !== hosts.lastIndexOf(host));
        return (
          <button
            key={url}
            type="button"
            className="link-action"
            title={url}
            aria-label={`Open ${label} in browser`}
            onClick={() => open(url, onError)}
          >
            <External size={13} aria-hidden="true" />
            <span>{links.length === 1 ? `Open ${label} in browser` : label}</span>
          </button>
        );
      })}
      {links.length > SHOWN_LINKS ? (
        <button
          type="button"
          className="link-action"
          aria-expanded={all}
          onClick={() => {
            list.capture();
            setAll((value) => !value);
          }}
        >
          {all ? "Show fewer" : `+${links.length - SHOWN_LINKS} more`}
        </button>
      ) : null}
    </div>
  );
}

export function OpenLinkButton({ url, onError }: { url: string; onError?: OnError }) {
  return (
    <button
      type="button"
      className="link-icon"
      title={`Open ${url} in browser`}
      aria-label={`Open ${linkLabel(url)} in browser`}
      onClick={() => open(url, onError)}
    >
      <External size={12} aria-hidden="true" />
    </button>
  );
}
