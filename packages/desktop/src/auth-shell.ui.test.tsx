import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AuthShell } from "./components/AuthShell.tsx";
import { WindowTitlebar } from "./titlebar.tsx";

it.each(["Create your account", "Sign in"])("shows one brand and heading for %s", (title) => {
  const { container } = render(<AuthShell><h1>{title}</h1></AuthShell>);
  expect(screen.getAllByText("DeadLetterBot")).toHaveLength(1);
  expect(screen.getByRole("heading")).toHaveTextContent(title);
  expect(container.querySelectorAll(".live-kitty")).toHaveLength(1);
});

it.each([
  ["win32", true, 0],
  ["win32", false, 3],
  ["darwin", false, 0],
  ["linux", false, 3],
] as const)("renders the correct caption for %s native=%s", (platform, nativeCaption, count) => {
  const previous = window.agentOS;
  try {
    window.agentOS = { ...previous, platform, nativeCaption };
    const { container } = render(<WindowTitlebar auth onSearch={vi.fn()} onError={vi.fn()} />);
    expect(container.querySelectorAll(".titlebar-controls button")).toHaveLength(count);
  } finally {
    window.agentOS = previous;
  }
});
