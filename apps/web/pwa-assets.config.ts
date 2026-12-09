import { defineConfig, minimal2023Preset } from "@vite-pwa/assets-generator/config";

// Generates the app icons in public/ from public/icon.svg: `bun run icons`.
export default defineConfig({
  preset: {
    ...minimal2023Preset,
    maskable: {
      ...minimal2023Preset.maskable,
      padding: 0.1,
      resizeOptions: { background: "#2e2a5a" },
    },
    apple: { ...minimal2023Preset.apple, padding: 0.1, resizeOptions: { background: "#2e2a5a" } },
  },
  images: ["public/icon.svg"],
});
