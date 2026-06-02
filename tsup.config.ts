import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  outExtension({ format }) {
    return { js: format === "cjs" ? ".cjs" : ".js" };
  },
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  // Keep the host app's React / data / routing singletons — never bundle them.
  external: [
    "react",
    "react-dom",
    "react/jsx-runtime",
    "react-router-dom",
    "@tanstack/react-query",
  ],
  // Resolve the mirrored "@/..." imports the copied feature uses, so the
  // sources stay byte-for-byte faithful to the app (easy to re-sync).
  esbuildOptions(options) {
    options.alias = { "@": "./src" };
    // Preserve "use client" if any component declares it.
    options.banner = { js: '"use client";' };
  },
});
