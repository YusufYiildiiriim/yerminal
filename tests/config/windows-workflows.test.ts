import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const release = readFileSync(".github/workflows/release.yml", "utf8");

describe("Windows and Linux delivery workflows", () => {
  it("runs frontend and Rust checks on Windows", () => {
    expect(ci).toMatch(/runs-on:\s*windows-latest/);
    for (const command of ["npm ci", "npm run build", "npm run test:run", "cargo test --locked", "cargo clippy"]) expect(ci).toContain(command);
  });
  it("runs a Linux CI job on Ubuntu", () => {
    expect(ci).toMatch(/^\s*linux:\s*$/m);
    expect(ci).toMatch(/runs-on:\s*ubuntu-22\.04/);
    expect(ci).toContain("libwebkit2gtk-4.1-dev");
  });
  it("builds both Windows installers", () => {
    expect(release).toMatch(/platform:\s*windows-latest/);
    expect(release).toMatch(/bundles:\s*nsis,msi/);
    expect(release).toContain("releaseDraft: true");
    expect(release).toContain("needs.build-upload.result == 'success'");
  });
  it("builds deb and AppImage packages on Linux", () => {
    expect(release).toMatch(/platform:\s*ubuntu-22\.04\s+bundles:\s*deb,appimage/);
  });
});
