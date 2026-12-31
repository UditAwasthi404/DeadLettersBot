import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PermissionModePicker } from "./PermissionModePicker.tsx";

describe("permission mode picker", () => {
  it("opens the chat permission choices and reports the one picked", async () => {
    const onChange = vi.fn();
    render(<PermissionModePicker value="full" onChange={onChange} />);

    await userEvent.click(screen.getByRole("button", { name: "Permission mode: Full control" }));
    expect(screen.getByRole("menu", { name: "Permission mode" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /Ask each time/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /Ask once/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /Hand over/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("menuitemradio", { name: /Ask each time/ }));
    expect(onChange).toHaveBeenCalledWith("each");
    expect(screen.queryByRole("menu", { name: "Permission mode" })).not.toBeInTheDocument();
  });
});
