import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

let loaded = false;

export function loadEnvFiles(): void {
  if (loaded) return;
  loaded = true;
  for (const file of [".env.local", ".env"]) {
    if (!existsSync(file)) continue;
    const parsed = parseEnv(readFileSync(file, "utf8"));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}
