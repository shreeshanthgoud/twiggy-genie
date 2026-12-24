import { existsSync } from "node:fs";

let loaded = false;

export function loadEnvFiles(): void {
  if (loaded) return;
  loaded = true;
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) {
      process.loadEnvFile(file);
    }
  }
}
