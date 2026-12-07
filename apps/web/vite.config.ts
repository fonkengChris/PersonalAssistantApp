import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development, /api is proxied to the Bun server, mirroring production where
// one Render service serves both the web app and /api from the same origin.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:3000" },
  },
});
