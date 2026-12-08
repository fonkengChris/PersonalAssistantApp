import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/react";

/** Talks to /api/auth on the same origin (Vite proxies it to Bun in development). */
export const authClient = createAuthClient({ plugins: [passkeyClient()] });

export const { useSession, signIn, signUp, signOut } = authClient;
