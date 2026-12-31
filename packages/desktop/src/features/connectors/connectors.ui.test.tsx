import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { listAppConnectors } from "../../../../connectors/src/apps.ts";
import { connectorBrand } from "../../ConnectorBrandIcon.tsx";
import { BotRail } from "../../components/BotRail.tsx";
import { OAUTH_SERVICES } from "../../oauth-services.ts";
import { ConnectorCatalog } from "./ConnectorCatalog.tsx";
import { CONNECTOR_CATALOG, connectorError, findConnector } from "./catalog.ts";

const item = (service: string, account?: string) => ({
  service,
  scopes: [],
  expiresAt: null,
  connectedAt: "2026-12-30T10:00:00Z",
  account,
});

function setup(items = [] as ReturnType<typeof item>[]) {
  const props = {
    onConnect: vi.fn(async () => {}),
    onConnectToken: vi.fn(async () => {}),
    onDisconnect: vi.fn(),
  };
  render(
    <Theme>
      <ConnectorCatalog items={items} {...props} />
    </Theme>,
  );
  return props;
}

describe("connector catalog", () => {
  it("matches the gateway catalog", () => {
    for (const app of listAppConnectors()) {
      const entry = findConnector(app.id);
      expect(entry?.label).toBe(app.label);
      expect(entry?.auth).toBe(app.auth);
      if (entry?.auth === "token")
        expect(entry.fields.map((f) => [f.key, Boolean(f.secret)])).toEqual(
          app.fields.map((f) => [f.key, Boolean(f.secret)]),
        );
    }
    expect(CONNECTOR_CATALOG.filter((entry) => entry.auth === "token")).toHaveLength(
      listAppConnectors().filter((app) => app.auth === "token").length,
    );
    for (const entry of CONNECTOR_CATALOG) {
      expect(connectorBrand(entry.id), entry.id).not.toBeNull();
      if (entry.auth === "oauth") expect(OAUTH_SERVICES).toContain(entry.oauth);
    }
  });

  it("filters by search and category", () => {
    setup();
    expect(screen.getAllByRole("article")).toHaveLength(CONNECTOR_CATALOG.length);
    fireEvent.click(screen.getByRole("button", { name: "Developer" }));
    expect(screen.getByRole("article", { name: "GitHub" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Gmail" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Search connectors"), { target: { value: "zzz" } });
    expect(screen.getByText("No matching connectors")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getAllByRole("article")).toHaveLength(CONNECTOR_CATALOG.length);
  });

  it("starts OAuth and disconnects shared sign-ins", async () => {
    const props = setup([item("microsoft")]);
    fireEvent.click(screen.getByRole("button", { name: "Connect Google Sheets" }));
    expect(props.onConnect).toHaveBeenCalledWith("google-sheets");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Teams" }));
    expect(props.onDisconnect).toHaveBeenCalledWith("microsoft");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Connect Google Sheets" })).toBeInTheDocument(),
    );
  });

  it("shows the account and filters to connected apps", () => {
    setup([item("github", "octo"), item("legacy")]);
    expect(screen.getByText("Connected · octo")).toBeInTheDocument();
    expect(screen.getByText("Other connected accounts")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connected · 2" }));
    expect(screen.queryByRole("article", { name: "Gmail" })).toBeNull();
  });

  it("keeps the token form open on failure and closes on success", async () => {
    const props = setup();
    props.onConnectToken.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'api:request': Error: Jira rejected these credentials.",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect Jira" }));
    const dialog = within(await screen.findByRole("dialog"));
    const submit = dialog.getByRole("button", { name: "Connect" });
    expect(submit).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Atlassian site"), { target: { value: "acme" } });
    fireEvent.change(dialog.getByLabelText("Account email"), { target: { value: "a@b.co" } });
    const secret = dialog.getByLabelText("API token");
    expect(secret).toHaveAttribute("type", "password");
    fireEvent.change(secret, { target: { value: " abc " } });
    fireEvent.click(submit);
    expect(await dialog.findByRole("alert")).toHaveTextContent(/^Jira rejected/);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(props.onConnectToken).toHaveBeenLastCalledWith("jira", {
      site: "acme",
      email: "a@b.co",
      token: "abc",
    });
  });

  it("explains an outdated gateway", () => {
    expect(connectorError(new Error("HTTP 404"))).toMatch(/Update the gateway/);
  });
});

describe("rail shortcuts", () => {
  it("opens connectors and settings", () => {
    const onOpenConnectors = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <BotRail
        bots={[{ id: "a", name: "Thor", role: "main" }]}
        selectedBotId="a"
        shortcutMod="Ctrl+"
        canCreateBot
        onSelectBot={vi.fn()}
        onNewBot={vi.fn()}
        onOpenConnectors={onOpenConnectors}
        onOpenSettings={onOpenSettings}
        activePage="connectors"
        offline
      />,
    );
    const connectors = screen.getByRole("button", { name: "Connectors" });
    expect(connectors).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Thor" })).not.toHaveAttribute("aria-current");
    fireEvent.click(connectors);
    fireEvent.click(screen.getByRole("button", { name: "Settings · Offline" }));
    expect(onOpenConnectors).toHaveBeenCalled();
    expect(onOpenSettings).toHaveBeenCalled();
  });
});
