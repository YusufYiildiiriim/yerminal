// Fails when a tracked text file holds Turkish-specific letters outside the allowlist (issue #182).
// The repository is English only; the allowlist holds the translated README, the author's name in
// LICENSE and fixtures that exist to test non-ASCII handling.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const ALLOWED = new Set([
  "README.tr.md",
  "scripts/check-english.mjs", // holds the Turkish letter pattern itself
  "README.md:1",
  "LICENSE:3",
  "src-tauri/src/terminal/output/tests.rs",
  "src-tauri/src/terminal/reader/tests.rs",
  "src-tauri/src/terminal/session/tests.rs",
  "src-tauri/src/workspace_fs/tests/file_io.rs",
  "src/dev/DiffMock.tsx",
  "tests/git/remoteUrl.test.ts",
  "tests/terminal/terminalInput.test.ts",
]);
const TURKISH = /[ıİşŞğĞüÜöÖçÇ]/u;

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
const found = [];
for (const file of files) {
  if (ALLOWED.has(file)) continue;
  let bytes;
  try { bytes = readFileSync(file); } catch { continue; }
  if (bytes.includes(0)) continue; // binary
  bytes.toString("utf8").split("\n").forEach((line, index) => {
    if (TURKISH.test(line) && !ALLOWED.has(`${file}:${index + 1}`)) found.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`);
  });
}
if (found.length > 0) {
  console.error(`Turkish text found (the repository is English only, see issue #182):\n${found.join("\n")}`);
  process.exit(1);
}
console.log(`English check passed (${files.length} files).`);
