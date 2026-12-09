import { passkeyClient } from "@better-auth/passkey/client";
import { adminClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Talks to /api/auth on the same origin (Vite proxies it to Bun in development). */
export const authClient = createAuthClient({ plugins: [passkeyClient(), adminClient()] });

export const { useSession, signIn, signUp, signOut } = authClient;
