import { describe, expect, test } from "bun:test";
import { arrangeBots, moveId, orderByIds, parseAgentOrder, reorderId } from "./agent-order.ts";

describe("agent order", () => {
  test("applies a saved order and keeps new agents at the end", () => {
    const bots = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(orderByIds(bots, ["c", "a"]).map((bot) => bot.id)).toEqual(["c", "a", "b"]);
  });

  test("reads a saved id list and ignores junk", () => {
    expect(parseAgentOrder('["b","a",1]')).toEqual(["b", "a"]);
    expect(parseAgentOrder("nope")).toEqual([]);
    expect(parseAgentOrder(null)).toEqual([]);
  });

  test("reorders in both directions", () => {
    expect(reorderId(["a", "b", "c"], "a", "b")).toEqual(["b", "a", "c"]);
    expect(reorderId(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
  });

  test("puts pinned bots first", () => {
    const bots = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(arrangeBots(bots, ["b", "a", "c"], ["c"]).map((bot) => bot.id)).toEqual(["c", "b", "a"]);
  });

  test("moves one id onto another", () => {
    expect(moveId(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveId(["a", "b", "c"], "a", "a")).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b"], "missing", "a")).toEqual(["a", "b"]);
  });
});