import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: process.env.APP_BASE ?? "./",
  plugins: [react(), tailwindcss()],
  build: { target: "es2018", outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 700 },
  test: { include: ["src/**/*.test.ts"] },
});
