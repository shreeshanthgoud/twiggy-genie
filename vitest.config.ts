import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      DATABASE_URL: "",
      PGLITE_DATA_DIR: ".data/vitest-pgdata",
      DELIVERY_SPEED_KMH: "20",
    },
    globalSetup: ["./tests/global-setup.ts"],
  },
});
