import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function listTsx(dir: string): string[] {
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listTsx(path);
    const isSource = name.endsWith(".tsx") || (name.endsWith(".ts") && !name.endsWith(".d.ts"));
    return isSource ? [path] : [];
  });
}

/**
 * Source text for markup-level tests: App.tsx first, then every feature, component and shell .tsx/.ts file (hooks live in .ts).
 * App markup moves into feature files as App is split, so these tests read the whole UI source.
 */
export function readAppSource(): string {
  const srcDir = join(process.cwd(), "src");
  const files = [join(srcDir, "App.tsx"), ...listTsx(join(srcDir, "features")), ...listTsx(join(srcDir, "components")), ...listTsx(join(srcDir, "shell"))];
  return files.map((file) => readFileSync(file, "utf8")).join("\n");
}
