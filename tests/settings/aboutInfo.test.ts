import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_LICENSE, buildDiagnostics, channelLabel, isAllowedProjectUrl, licenseName, newIssueUrl, platformLabel, releasesPageUrl, webviewLabel, whatsNewTitle } from "../../src/features/settings/aboutInfo";
import { RELEASES } from "../../src/features/releaseNotes/releaseNotes";

const WINDOWS_EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36 Edg/131.0.2903.70";

describe("channelLabel", () => {
  it("labels plain x.y.z versions as Stable and prerelease versions as Preview", () => {
    expect(channelLabel("0.4.4")).toBe("Stable");
    expect(channelLabel("0.5.0-beta.1")).toBe("Preview");
  });
});

describe("platformLabel", () => {
  it("names the operating system from the user agent", () => {
    expect(platformLabel(WINDOWS_EDGE)).toBe("Windows");
    expect(platformLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe("macOS");
    expect(platformLabel("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Linux");
    expect(platformLabel("unknown agent")).toBe("Unknown");
  });
});

describe("webviewLabel", () => {
  it("reports the WebView2 version from the Edg token of the user agent", () => {
    expect(webviewLabel(WINDOWS_EDGE)).toBe("WebView2 131.0.2903.70");
    expect(webviewLabel("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Unknown");
  });
});

describe("buildDiagnostics", () => {
  it("lists version, channel, platform and webview as plain text lines", () => {
    expect(buildDiagnostics({ version: "0.4.4", userAgent: WINDOWS_EDGE }).split("\n")).toEqual([
      "Yerminal v0.4.4 (Stable)",
      "Platform: Windows",
      "Webview: WebView2 131.0.2903.70",
    ]);
  });
});

describe("license", () => {
  it("takes the license name from the first line of a LICENSE text", () => {
    expect(licenseName("MIT License\n\nCopyright (c) 2026 Someone")).toBe("MIT");
  });

  it("is the license name of the LICENSE file in the repository", () => {
    const text = readFileSync(resolve(process.cwd(), "LICENSE"), "utf8");
    expect(APP_LICENSE).toBe(licenseName(text));
    expect(APP_LICENSE).toBe("MIT");
  });
});

describe("project links", () => {
  it("builds the releases page and the new issue page from the repository", () => {
    expect(releasesPageUrl()).toBe(`${RELEASES.repository}/releases`);
    expect(newIssueUrl()).toBe(`${RELEASES.repository}/issues/new`);
  });

  it("allows only the repository, its releases, new issue and issue pages", () => {
    expect(isAllowedProjectUrl(RELEASES.repository)).toBe(true);
    expect(isAllowedProjectUrl(releasesPageUrl())).toBe(true);
    expect(isAllowedProjectUrl(newIssueUrl())).toBe(true);
    expect(isAllowedProjectUrl(`${RELEASES.repository}/issues/12`)).toBe(true);
    expect(isAllowedProjectUrl("https://example.com/")).toBe(false);
    expect(isAllowedProjectUrl(`${RELEASES.repository}/../evil`)).toBe(false);
  });
});

describe("whatsNewTitle", () => {
  it("names the running version's entry What's new", () => {
    expect(whatsNewTitle({ version: "0.4.4", date: "2026-12-05", issues: [] }, "0.4.4")).toBe("What's new in v0.4.4");
  });

  it("names an unreleased entry Planned for its version", () => {
    expect(whatsNewTitle({ version: "0.4.5", date: null, issues: [] }, "0.4.4")).toBe("Planned for v0.4.5");
  });

  it("names a past dated release Latest release, never Planned", () => {
    expect(whatsNewTitle({ version: "0.4.3", date: "2026-11-30", issues: [] }, "0.4.9")).toBe("Latest release · v0.4.3");
  });
});
