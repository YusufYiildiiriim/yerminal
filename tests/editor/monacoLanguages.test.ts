import { describe, expect, it, vi } from "vitest";
import { createMonacoLanguages } from "../../src/features/editor/monacoLanguages";

vi.mock("monaco-editor/languages/definitions/razor/razor", () => ({ conf: {}, language: {} }));
vi.mock("monaco-editor/languages/definitions/xml/xml", () => ({ conf: {}, language: {} }));

function fakeMonaco() {
  return {
    languages: {
      setLanguageConfiguration: vi.fn(() => ({ dispose: vi.fn() })),
      setMonarchTokensProvider: vi.fn(() => ({ dispose: vi.fn() })),
    },
  };
}

describe("Monaco language registration for Razor and XML", () => {
  it("does not register disabled Razor or XML languages with Monaco", async () => {
    const monaco = fakeMonaco();
    const register = vi.fn(() => ({ dispose: vi.fn() }));
    const languages = createMonacoLanguages(monaco as never, register);
    languages.setEnabled(["csharp"]);
    expect(await languages.ensure("Views/Index.cshtml")).toBe("plaintext");
    expect(await languages.ensure("Views/Home.razor")).toBe("plaintext");
    expect(await languages.ensure("App.csproj")).toBe("plaintext");
    expect(register).not.toHaveBeenCalled();
    expect(monaco.languages.setMonarchTokensProvider).not.toHaveBeenCalled();
  });

  it("registers enabled Razor with its .cshtml and .razor extensions", async () => {
    const register = vi.fn(() => ({ dispose: vi.fn() }));
    const languages = createMonacoLanguages(fakeMonaco() as never, register);
    languages.setEnabled(["razor"]);
    expect(await languages.ensure("Views/Index.CSHTML")).toBe("razor");
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ id: "razor", extensions: expect.arrayContaining([".cshtml", ".razor"]) }));
  });

  it("registers enabled XML with .csproj, .props and .targets extensions", async () => {
    const register = vi.fn(() => ({ dispose: vi.fn() }));
    const languages = createMonacoLanguages(fakeMonaco() as never, register);
    languages.setEnabled(["xml"]);
    expect(await languages.ensure("App.csproj")).toBe("xml");
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ id: "xml", extensions: expect.arrayContaining([".csproj", ".props", ".targets"]) }));
  });
});
