import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { configQuery, sessionQuery } from "@/lib/queries";

export const Route = createFileRoute("/sign-in")({
  validateSearch: z.object({ redirect: z.string().optional() }),
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session) throw redirect({ to: "/" });
  },
  component: SignIn,
});

type Mode = "sign-in" | "sign-up" | "forgot";

function SignIn() {
  const { redirect: next } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  // Sign-up is usually closed: an admin adds people from My account → Users.
  const signupOpen = useQuery(configQuery).data?.signupOpen ?? false;
  const passkeysSupported = typeof window !== "undefined" && "PublicKeyCredential" in window;

  async function signedIn() {
    // Fetch it fresh: the cache still says "signed out", and the app's guard reads the cache
    // (invalidating alone isn't enough, as nothing is watching the session query).
    await queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 });
    // Only follow same-app paths, never an external URL.
    const target = next?.startsWith("/") && !next.startsWith("//") ? next : "/";
    await navigate({ to: target });
  }

  function switchTo(m: Mode) {
    setMode(m);
    setError(null);
    setResetSent(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    if (mode === "forgot") {
      const { error } = await authClient.requestPasswordReset({
        email,
        redirectTo: "/reset-password",
      });
      setBusy(false);
      if (error) return setError(error.message ?? "Something went wrong. Please try again.");
      return setResetSent(true);
    }
    const { error } =
      mode === "sign-in"
        ? await authClient.signIn.email({ email, password })
        : await authClient.signUp.email({ name, email, password });
    setBusy(false);
    if (error) return setError(error.message ?? "Something went wrong. Please try again.");
    await signedIn();
  }

  async function signInWithPasskey() {
    setError(null);
    const result = await authClient.signIn.passkey();
    if (result?.error) return setError("That passkey didn't work. Try your password instead.");
    await signedIn();
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-2xl">Personal Assistant</CardTitle>
          <CardDescription>
            {mode === "sign-in"
              ? "Welcome back."
              : mode === "sign-up"
                ? "Create your account to get started."
                : "We'll email you a link to choose a new password."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {mode === "forgot" && resetSent ? (
            <p role="status" className="text-sm">
              If there's an account for <strong>{email}</strong>, a reset link is on its way. It
              works once, within the next hour. Do check your spam folder.
            </p>
          ) : (
            <form onSubmit={submit} className="grid gap-4">
              {mode === "sign-up" && (
                <div className="grid gap-2">
                  <Label htmlFor="name">Your name</Label>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    autoComplete="name"
                  />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="username webauthn"
                />
              </div>
              {mode !== "forgot" && (
                <div className="grid gap-2">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={12}
                    autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
                  />
                  {mode === "sign-up" && (
                    <p className="text-muted-foreground text-sm">At least 12 characters.</p>
                  )}
                  {mode === "sign-in" && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto justify-self-start p-0"
                      onClick={() => switchTo("forgot")}
                    >
                      Forgot your password?
                    </Button>
                  )}
                </div>
              )}
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
              <Button type="submit" disabled={busy} size="lg">
                {mode === "sign-in"
                  ? "Sign in"
                  : mode === "sign-up"
                    ? "Create account"
                    : "Send me a reset link"}
              </Button>
            </form>
          )}
          {mode === "sign-in" && passkeysSupported && (
            <Button variant="outline" size="lg" onClick={signInWithPasskey}>
              Sign in with a passkey
            </Button>
          )}
          {(mode !== "sign-in" || signupOpen) && (
            <Button
              variant="link"
              onClick={() => switchTo(mode === "sign-in" ? "sign-up" : "sign-in")}
            >
              {mode === "sign-in"
                ? "New here? Create an account"
                : mode === "sign-up"
                  ? "Already have an account? Sign in"
                  : "Back to sign in"}
            </Button>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
