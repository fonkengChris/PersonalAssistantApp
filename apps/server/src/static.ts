import type { Hono } from "hono";
import { serveStatic } from "hono/bun";

/**
 * Serves the built web app from the same origin as the API (production).
 * Hashed assets are cached for a year; index.html is never cached, so a deploy shows up
 * on the next open. Unknown non-API paths get index.html so client-side routes work.
 */
export function serveWebApp(app: Hono, distDir: string) {
  app.use(
    "/assets/*",
    serveStatic({
      root: distDir,
      onFound: (_path, c) => {
        c.header("Cache-Control", "public, max-age=31536000, immutable");
      },
    }),
  );
  app.use("*", async (c, next) => {
    if (c.req.path.startsWith("/api/")) return next();
    return serveStatic({ root: distDir })(c, next);
  });
  app.get("*", async (c, next) => {
    if (c.req.path.startsWith("/api/")) return next();
    c.header("Cache-Control", "no-cache");
    return serveStatic({ root: distDir, path: "index.html" })(c, next);
  });
}
