import { rmSync } from "node:fs";
import path from "node:path";

export default async function setup() {
  const dataDir = path.resolve(".data/vitest-pgdata");
  process.env.DATABASE_URL = "";
  process.env.PGLITE_DATA_DIR = dataDir;
  rmSync(dataDir, { recursive: true, force: true });

  const { applyMigrations } = await import("../src/server/db/migrator");
  await applyMigrations();

  const { seedDatabase } = await import("../src/server/db/seed");
  await seedDatabase({ quiet: true });

  const { closeDb } = await import("../src/server/db/client");
  await closeDb();
}
