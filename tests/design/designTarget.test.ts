import { describe, expect, it } from "vitest";
import { hostOf, targetOf } from "../../src/features/design/designTypes";

describe("design-open targets", () => {
  it("reads an app, a started program and a web page", () => {
    expect(targetOf({ app_id: "notepad" })).toEqual({ appId: "notepad" });
    expect(targetOf({ app_id: "design-launch-42", name: "myapp", launched: true })).toEqual({ appId: "design-launch-42", launched: true, name: "myapp" });
    expect(targetOf({ app_id: "design-launch-42", launched: true })).toEqual({ appId: "design-launch-42", launched: true, name: "design-launch-42" });
    expect(targetOf({ url: "http://localhost:5173/" })).toEqual({ url: "http://localhost:5173/" });
  });

  it("names nothing for an empty target", () => {
    expect(targetOf(null)).toBeNull();
    expect(targetOf(undefined)).toBeNull();
    expect(targetOf({})).toBeNull();
    expect(targetOf({ app_id: "" })).toBeNull();
  });

  it("names a page by its host", () => {
    expect(hostOf("http://localhost:5173/a?b")).toBe("localhost:5173");
    expect(hostOf("https://example.com")).toBe("example.com");
    expect(hostOf("not a url")).toBe("not a url");
  });
});
