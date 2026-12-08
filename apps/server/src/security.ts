/**
 * Security middleware (Stage 17): secure headers with a strict Content-Security-Policy, a
 * same-origin check against cross-site request forgery, HTTPS in production (rule 9), and a
 * per-user rate limit on the API.
 */
import { createMiddleware } from "hono/factory";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./http";
import { createRateLimiter } from "./rate-limit";

/**
 * The app loads nothing from other origins: scripts, fonts and icons are all bundled. Styles
 * allow inline because the toast library injects a <style> element. Sentry, when configured,
 * reports to its ingest hosts.
 */
export const securityHeaders = () =>
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      fontSrc: ["'self'"],
      connectSrc: ["'self'", "https://*.ingest.sentry.io", "https://*.ingest.de.sentry.io"],
      workerSrc: ["'self'"],
      manifestSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
    referrerPolicy: "strict-origin-when-cross-origin",
    strictTransportSecurity: "max-age=31536000; includeSubDomains",
    crossOriginEmbedderPolicy: false,
    permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [], usb: [] },
  });

/**
 * Production only: Render ends TLS in front of us and says how the request came in. Anything
 * over plain HTTP is sent to HTTPS (rule 9).
 */
export const httpsOnly = (production: boolean) =>
  createMiddleware(async (c, next) => {
    if (production && c.req.header("x-forwarded-proto") === "http") {
      const url = new URL(c.req.url);
      url.protocol = "https:";
      return c.redirect(url.toString(), 308);
    }
    await next();
  });

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Cross-site request forgery: a browser always sends Origin on POST, PATCH and DELETE, so a
 * changing request carrying another site's Origin is refused. Requests without one come from
 * outside a browser (no ambient cookies to abuse). Session cookies are also SameSite=Lax.
 */
export const sameOriginOnly = (appOrigin: () => string) =>
  createMiddleware(async (c, next) => {
    if (!SAFE.has(c.req.method)) {
      const origin = c.req.header("origin");
      if (origin && origin !== appOrigin()) {
        return c.json({ error: "That request came from another site, so it was refused." }, 403);
      }
    }
    await next();
  });

/** Per signed-in user: generous for the app, a ceiling for anything runaway. */
export function userRateLimit(limit = 600, windowMs = 60_000) {
  const limiter = createRateLimiter({ limit, windowMs });
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!limiter.allow(c.var.user.id, c.var.now.getTime())) {
      return c.json(
        { error: "That's a lot of requests at once. Wait a minute and try again." },
        429,
      );
    }
    await next();
  });
}
