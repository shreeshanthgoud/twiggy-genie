import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { db, getDbBundle } from "./client";

export const DEFAULT_MIGRATIONS_FOLDER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../drizzle",
);

export async function applyMigrations(
  migrationsFolder: string = DEFAULT_MIGRATIONS_FOLDER,
): Promise<void> {
  const { driver } = getDbBundle();
  if (driver === "postgres") {
    await migratePostgres(db as unknown as Parameters<typeof migratePostgres>[0], {
      migrationsFolder,
    });
  } else {
    await migratePglite(db, { migrationsFolder });
  }
}
