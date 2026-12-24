import { applyMigrations, DEFAULT_MIGRATIONS_FOLDER } from "./migrator";
import { closeDb, dbDriver } from "./client";

async function main() {
  await applyMigrations();
  console.log(`Migrations applied using ${dbDriver} (${DEFAULT_MIGRATIONS_FOLDER})`);
}

main()
  .catch((error) => {
    console.error("Migration failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
