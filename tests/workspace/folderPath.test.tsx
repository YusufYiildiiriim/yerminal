import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FolderPath } from "../../src/features/workspace/FolderPath";

afterEach(cleanup);

describe("FolderPath", () => {
  it("renders the full path as text with the path as title", () => {
    const path = "C:\Users\Yusuf\projects\yerminal";
    const { container } = render(<FolderPath path={path} />);
    const small = container.querySelector("small") as HTMLElement;
    expect(small.textContent).toBe(path);
    expect(small).toHaveAttribute("title", path);
  });

  it("puts a break opportunity after each backslash and none after the last segment", () => {
    const { container } = render(<FolderPath path={"C:\\Users\\Yusuf\\projects\\yerminal"} />);
    const small = container.querySelector("small") as HTMLElement;
    expect(small.textContent).toBe("C:\\Users\\Yusuf\\projects\\yerminal");
    expect(small.querySelectorAll("wbr")).toHaveLength(4);
    expect(small.innerHTML).toBe("C:\\<wbr>Users\\<wbr>Yusuf\\<wbr>projects\\<wbr>yerminal");
  });

  it("breaks after forward slashes too and keeps a trailing separator", () => {
    const { container } = render(<FolderPath path="/home/u/x/" />);
    const small = container.querySelector("small") as HTMLElement;
    expect(small.textContent).toBe("/home/u/x/");
    expect(small.innerHTML).toBe("/<wbr>home/<wbr>u/<wbr>x/");
  });

  it("renders a path without separators as plain text", () => {
    const { container } = render(<FolderPath path="single" />);
    const small = container.querySelector("small") as HTMLElement;
    expect(small.querySelectorAll("wbr")).toHaveLength(0);
    expect(small.textContent).toBe("single");
  });
});
