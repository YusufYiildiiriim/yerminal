import { realpathSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";

// The worktrees under .temp link their node_modules to the main checkout's; Vite resolves those
// real paths, so the linked checkout must be in the serving allow list or dependency files
// (Monaco styles and modules) are refused and the editor draws broken.
function servingRoots(): string[] {
  const roots = [searchForWorkspaceRoot(process.cwd())];
  try {
    roots.push(realpathSync(join(process.cwd(), "node_modules")));
  } catch {
    // No node_modules yet; nothing extra to allow.
  }
  return roots;
}

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/target/**"] }, fs: { allow: servingRoots() } },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: { target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari13" },
});
