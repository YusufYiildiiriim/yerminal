import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewEntryInput, validateEntryName } from "../../src/features/workspace/NewEntryInput";

afterEach(cleanup);

function renderInput(overrides: Partial<Parameters<typeof NewEntryInput>[0]> = {}) {
  const props = {
    kind: "file" as const,
    parentLabel: "src",
    x: 10,
    y: 10,
    existingNames: ["main.ts"],
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<NewEntryInput {...props} />);
  return props;
}

describe("validateEntryName", () => {
  it("rejects empty and whitespace-only names", () => {
    expect(validateEntryName("   ", [])).toMatch(/enter a name/i);
  });

  it("rejects path separators", () => {
    expect(validateEntryName("a/b", [])).toMatch(/\//);
    expect(validateEntryName("a\\b", [])).toMatch(/\\/);
  });

  it("rejects characters reserved on Windows", () => {
    for (const name of ["a<b", "a>b", "a:b", 'a"b', "a|b", "a?b", "a*b"]) {
      expect(validateEntryName(name, [])).not.toBeNull();
    }
  });

  it("rejects dot and dot-dot names", () => {
    expect(validateEntryName(".", [])).not.toBeNull();
    expect(validateEntryName("..", [])).not.toBeNull();
  });

  it("rejects Windows device names on the stem before the first dot, ignoring case", () => {
    for (const name of ["CON", "prn", "Aux", "NUL", "COM1", "com9", "LPT1", "lpt9", "nul.txt", "lpt9.md", "CON.tar.gz"]) {
      expect(validateEntryName(name, []), name).toMatch(/reserved/i);
    }
  });

  it("accepts names that only start with a device name", () => {
    for (const name of ["console", "con1x.txt", "COM10", "nulls.md", "lptx"]) {
      expect(validateEntryName(name, []), name).toBeNull();
    }
  });

  it("rejects a name that already exists, ignoring case", () => {
    expect(validateEntryName("main.ts", ["main.ts"])).toMatch(/already exists/i);
    expect(validateEntryName("MAIN.ts", ["main.ts"])).toMatch(/already exists/i);
  });

  it("accepts a plain name and returns null", () => {
    expect(validateEntryName("notes.md", ["main.ts"])).toBeNull();
  });
});

describe("NewEntryInput", () => {
  it("focuses the name field when it opens", () => {
    renderInput();
    expect(screen.getByRole("textbox", { name: /new file/i })).toHaveFocus();
  });

  it("labels a folder draft as a new folder", () => {
    renderInput({ kind: "folder" });
    expect(screen.getByRole("textbox", { name: /new folder/i })).toBeInTheDocument();
  });

  it("confirms the trimmed name on Enter", () => {
    const props = renderInput();
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "  notes.md  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onSubmit).toHaveBeenCalledWith("notes.md");
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("cancels on Escape without submitting", () => {
    const props = renderInput();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("shows an inline error and keeps the field open for an invalid name", () => {
    const props = renderInput();
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "a/b" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent(/\//);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("shows an error for a name that already exists", () => {
    const props = renderInput();
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "main.ts" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent(/already exists/i);
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("clears the error once the name becomes valid", () => {
    renderInput();
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "ok.txt" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the field open with its text when the input itself scrolls", () => {
    const props = renderInput();
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "a-very-long-file-name-that-scrolls.md" } });
    fireEvent.scroll(input);
    expect(props.onCancel).not.toHaveBeenCalled();
    expect(input).toHaveValue("a-very-long-file-name-that-scrolls.md");
  });

  it("cancels when the page scrolls, like the context menu", () => {
    const props = renderInput();
    fireEvent.scroll(document.body);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("cancels on an outside pointer down", () => {
    const props = renderInput();
    fireEvent.mouseDown(document.body);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });
});
