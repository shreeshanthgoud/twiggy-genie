import { mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { loadEnvFiles } from "./env";
import * as schema from "./schema";

loadEnvFiles();

export type Db = PgliteDatabase<typeof schema>;
export type DbDriver = "postgres" | "pglite";

type DbBundle = {
  db: Db;
  driver: DbDriver;
  close: () => Promise<void>;
};

const globalForDb = globalThis as typeof globalThis & {
  __twiggyDb?: DbBundle;
};

function createBundle(): DbBundle {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const client = postgres(databaseUrl, { max: 1 });
    return {
      db: drizzlePostgres(client, { schema }) as unknown as Db,
      driver: "postgres",
      close: async () => {
        await client.end();
      },
    };
  }

  const dataDir = process.env.PGLITE_DATA_DIR?.trim() || ".data/pgdata";
  mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  return {
    db: drizzlePglite(client, { schema }),
    driver: "pglite",
    close: async () => {
      await client.close();
    },
  };
}

export function getDbBundle(): DbBundle {
  if (!globalForDb.__twiggyDb) {
    globalForDb.__twiggyDb = createBundle();
  }
  return globalForDb.__twiggyDb;
}

export const db = getDbBundle().db;
export const dbDriver = getDbBundle().driver;

export async function closeDb(): Promise<void> {
  const bundle = globalForDb.__twiggyDb;
  if (bundle) {
    delete globalForDb.__twiggyDb;
    await bundle.close();
  }
}
