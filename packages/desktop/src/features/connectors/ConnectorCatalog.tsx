import { Dialog, TextField } from "@radix-ui/themes";
import { type FormEvent, useEffect, useId, useState } from "react";
import { ConnectorBrandIcon } from "../../ConnectorBrandIcon.tsx";
import { AppButton } from "../../components/AppButton.tsx";
import { EmptyState } from "../../components/EmptyState.tsx";
import { ExternalLink } from "../../components/ExternalLink.tsx";
import { External, Search } from "../../design/icons/index.ts";
import { useRetained } from "../../design/motion.ts";
import type { OAuthService } from "../../oauth-services.ts";
import { type ConnectorItem, connectorServiceLabel } from "../app-runtime.tsx";
import {
  CONNECTOR_CATALOG,
  CONNECTOR_CATEGORIES,
  type CatalogConnector,
  type ConnectorCategory,
  type TokenConnector,
  connectionId,
  connectorError,
  matchesConnector,
} from "./catalog.ts";

type Filter = "all" | "connected" | ConnectorCategory;

type Props = {
  items: readonly ConnectorItem[];
  /** Resolves once the sign-in finishes or the wait runs out. Rejects if it can't start. */
  onConnect: (service: OAuthService) => Promise<void>;
  onConnectToken: (service: string, credentials: Record<string, string>) => Promise<void>;
  onDisconnect: (service: string) => void;
};

function connectedDetail(item: ConnectorItem): string {
  const since = `Connected ${new Date(item.connectedAt).toLocaleString()}`;
  return item.scopes.length ? `${since}\nScopes: ${item.scopes.join(", ")}` : since;
}

function TokenForm({
  entry,
  onSubmit,
}: {
  entry: TokenConnector;
  onSubmit: (credentials: Record<string, string>) => Promise<void>;
}) {
  const formId = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = entry.fields.every((field) => values[field.key]?.trim());

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit(
        Object.fromEntries(
          entry.fields.map((field) => [field.key, values[field.key]?.trim() ?? ""]),
        ),
      );
    } catch (err) {
      setError(connectorError(err));
      setBusy(false);
    }
  }

  return (
    <form className="connector-setup" onSubmit={(event) => void submit(event)}>
      <div className="connector-setup-link">
        <ExternalLink url={entry.setupUrl} onError={(err) => setError(connectorError(err))}>
          {entry.id === "hubspot" ? "How to create a key" : `Open ${entry.label}`}
          <External size={13} aria-hidden="true" />
        </ExternalLink>
      </div>
      {entry.fields.map((field, index) => (
        <label key={field.key} htmlFor={formId + field.key}>
          {field.label}
          <TextField.Root
            id={formId + field.key}
            className="app-field"
            type={field.secret ? "password" : field.key === "email" ? "email" : "text"}
            autoComplete={field.secret ? "new-password" : "off"}
            spellCheck={false}
            autoFocus={index === 0}
            required
            maxLength={4096}
            placeholder={field.placeholder}
            value={values[field.key] ?? ""}
            disabled={busy}
            onChange={(event) => {
              const value = event.target.value;
              setValues((current) => ({ ...current, [field.key]: value }));
              setError("");
            }}
          />
        </label>
      ))}
      {error ? (
        <p className="connector-setup-error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="connector-setup-note">
        Credentials are checked with {entry.label} and stored encrypted.
      </p>
      <div className="memory-actions">
        <Dialog.Close>
          <AppButton type="button">Cancel</AppButton>
        </Dialog.Close>
        <AppButton type="submit" className="primary" disabled={!ready || busy}>
          {busy ? "Connecting…" : "Connect"}
        </AppButton>
      </div>
    </form>
  );
}

export function ConnectorCatalog({ items, onConnect, onConnectToken, onDisconnect }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [setup, setSetup] = useState<TokenConnector | null>(null);
  const [waiting, setWaiting] = useState<readonly string[]>([]);
  const [filtered, setFiltered] = useState(false);
  const shownSetup = useRetained(setup);

  const byService = new Map(items.map((item) => [item.service, item]));
  const connectionOf = (entry: CatalogConnector) =>
    byService.get(entry.id) ?? byService.get(connectionId(entry));
  const known = new Set(CONNECTOR_CATALOG.flatMap((entry) => [entry.id, connectionId(entry)]));
  const others = items.filter((item) => !known.has(item.service));
  const active: Filter = filter === "connected" && !items.length ? "all" : filter;

  useEffect(() => {
    if (filter === "connected" && !items.length) setFilter("all");
  }, [filter, items.length]);

  const visible = CONNECTOR_CATALOG.filter(
    (entry) =>
      matchesConnector(entry, query) &&
      (active === "all" ||
        (active === "connected" ? Boolean(connectionOf(entry)) : entry.category === active)),
  );
  // Connected apps lead the unfiltered list.
  if (active === "all")
    visible.sort((a, b) => Number(Boolean(connectionOf(b))) - Number(Boolean(connectionOf(a))));

  const filters: Array<{ id: Filter; label: string }> = [
    { id: "all", label: "All" },
    ...(items.length ? [{ id: "connected" as const, label: `Connected · ${items.length}` }] : []),
    ...CONNECTOR_CATEGORIES,
  ];

  async function start(entry: CatalogConnector) {
    if (entry.auth === "token") {
      setSetup(entry);
      return;
    }
    setWaiting((current) => [...current, entry.oauth]);
    try {
      await onConnect(entry.oauth);
    } finally {
      setWaiting((current) => current.filter((service) => service !== entry.oauth));
    }
  }

  function reset() {
    setQuery("");
    setFilter("all");
  }

  return (
    <>
      <div className="connector-toolbar">
        <TextField.Root
          className="app-field connector-search"
          type="search"
          aria-label="Search connectors"
          placeholder={`Search ${CONNECTOR_CATALOG.length} connectors`}
          value={query}
          onChange={(event) => {
            setFiltered(true);
            setQuery(event.target.value);
          }}
        >
          <TextField.Slot>
            <Search size={16} aria-hidden="true" />
          </TextField.Slot>
        </TextField.Root>
        {/* biome-ignore lint/a11y/useSemanticElements: a row of toggle buttons */}
        <div className="connector-filters" role="group" aria-label="Filter connectors">
          {filters.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`connector-filter${active === option.id ? " is-selected" : ""}`}
              aria-pressed={active === option.id}
              onClick={() => {
                setFiltered(true);
                setFilter(option.id);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {visible.length ? (
        <div
          className="connector-grid connector-catalog"
          data-filtering={filtered ? "" : undefined}
        >
          {visible.map((entry) => {
            const connection = connectionOf(entry);
            const pending = !connection && waiting.includes(connectionId(entry));
            const shared = connectionId(entry) === "microsoft";
            const status = connection
              ? connection.account
                ? `Connected · ${connection.account}`
                : "Connected"
              : pending
                ? "Finish signing in using your browser"
                : entry.summary;
            return (
              <article
                key={entry.id}
                className={`memory-entry connector-card${connection ? " is-on" : ""}`}
                aria-label={entry.label}
              >
                <div className="connector-card-head">
                  <ConnectorBrandIcon service={entry.id} size={22} />
                  <div>
                    <strong>{entry.label}</strong>
                    <small
                      title={
                        connection
                          ? connectedDetail(connection)
                          : shared
                            ? "One Microsoft sign-in covers OneDrive, Outlook, Teams, and SharePoint."
                            : entry.summary
                      }
                    >
                      {status}
                    </small>
                  </div>
                  <div className="memory-actions">
                    {connection ? (
                      <AppButton
                        type="button"
                        aria-label={`Disconnect ${entry.label}`}
                        onClick={() => onDisconnect(connection.service)}
                      >
                        Disconnect
                      </AppButton>
                    ) : (
                      <AppButton
                        type="button"
                        aria-label={`${pending ? "Retry" : "Connect"} ${entry.label}`}
                        onClick={() => void start(entry)}
                      >
                        {pending ? "Retry" : "Connect"}
                      </AppButton>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          compact
          icon={Search}
          title="No matching connectors"
          description="Try another search, or add the service as an MCP server below."
          action={
            <AppButton type="button" onClick={reset}>
              Show all
            </AppButton>
          }
        />
      )}
      {others.length > 0 && <h3>Other connected accounts</h3>}
      {others.map((item) => (
        <article className="memory-entry connector-connected-row" key={item.service}>
          <div className="connector-card-head">
            <ConnectorBrandIcon service={item.service} size={24} />
            <div>
              <strong>{connectorServiceLabel(item.service)}</strong>
              <small>Connected {new Date(item.connectedAt).toLocaleString()}</small>
            </div>
          </div>
          <p>Scopes: {item.scopes.join(", ") || "provider defaults"}</p>
          <div className="memory-actions">
            <AppButton type="button" onClick={() => onDisconnect(item.service)}>
              Disconnect
            </AppButton>
          </div>
        </article>
      ))}
      <Dialog.Root
        open={setup !== null}
        onOpenChange={(open) => {
          if (!open) setSetup(null);
        }}
      >
        {shownSetup ? (
          <Dialog.Content maxWidth="460px" className="connector-dialog">
            <div className="connector-dialog-head">
              <ConnectorBrandIcon service={shownSetup.id} size={22} />
              <Dialog.Title>Connect {shownSetup.label}</Dialog.Title>
            </div>
            <Dialog.Description size="2">{shownSetup.setup}</Dialog.Description>
            <TokenForm
              key={shownSetup.id}
              entry={shownSetup}
              onSubmit={async (credentials) => {
                await onConnectToken(shownSetup.id, credentials);
                setSetup((current) => (current?.id === shownSetup.id ? null : current));
              }}
            />
          </Dialog.Content>
        ) : null}
      </Dialog.Root>
    </>
  );
}
