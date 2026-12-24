import { fileURLToPath } from "node:url";
import path from "node:path";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { closeDb, db, getDbBundle } from "./client";

const migrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../drizzle",
);

async function main() {
  const { driver } = getDbBundle();
  if (driver === "postgres") {
    await migratePostgres(db as unknown as Parameters<typeof migratePostgres>[0], {
      migrationsFolder,
    });
  } else {
    await migratePglite(db, { migrationsFolder });
  }
  console.log(`Migrations applied using ${driver} (${migrationsFolder})`);
}

main()
  .catch((error) => {
    console.error("Migration failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
