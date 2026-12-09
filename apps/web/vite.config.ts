import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// In development, /api is proxied to the Bun server, mirroring production where
// one Render service serves both the web app and /api from the same origin.
export default defineConfig({
  plugins: [
    // Must come before react(): generates src/routeTree.gen.ts from src/routes.
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    // Installable app: manifest, icons, and our own service worker (src/sw.ts) for the
    // offline app shell plus push notifications. It runs in development too, so the phone
    // (over adb reverse) gets push from the dev server.
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: false, // registered in main.tsx
      manifest: {
        name: "Personal Assistant",
        short_name: "Assistant",
        description: "Keeps in touch with your people and keeps your bills covered.",
        lang: "en-GB",
        id: "/",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait",
        // Night blue, the logo's background (public/icon.svg): the launch splash shows the
        // icon on this colour, so it opens as one seamless square. Once the page loads, the
        // theme-color meta tags in index.html (kept in step by src/lib/theme.ts) take over.
        background_color: "#2e2a5a",
        theme_color: "#2e2a5a",
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml" },
          { src: "pwa-64x64.png", sizes: "64x64", type: "image/png" },
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      injectManifest: { globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"] },
      devOptions: { enabled: true, type: "module", navigateFallback: "index.html" },
    }),
  ],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:3000" },
  },
});
