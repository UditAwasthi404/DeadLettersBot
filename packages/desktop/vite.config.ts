import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { sizeScalingCss } from "./scripts/size-scaling-css.mjs";

export default defineConfig({
  root: ".",
  // Read CLERK_PUBLISHABLE_KEY from the repository .env without exposing CLERK_SECRET_KEY.
  envDir: "../..",
  envPrefix: ["VITE_", "CLERK_PUBLISHABLE_KEY", "CLERK_MOCK"],
  base: "./",
  css: { postcss: { plugins: [sizeScalingCss()] } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: { input: ["index.html", "pet.html", "point-chat.html"] },
  },
  server: { port: 5173, strictPort: true },
  plugins: [
    react(),
    {
      name: "dev-csp",
      apply: "serve",
      transformIndexHtml(html) {
        return html.replace(
          /connect-src ([^;]+);/,
          (_directive, sources: string) =>
            `connect-src ${sources} http://127.0.0.1:5173 ws://127.0.0.1:5173;`,
        );
      },
    },
  ],
});
