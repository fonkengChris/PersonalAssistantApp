import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

const MIN_PASSWORD = 12;

/**
 * Where the reset email's link lands (and an admin's welcome link, with `welcome=1`) (via /api/auth/reset-password/<token>, which adds the
 * token, or an error when the link is used or out of date).
 */
export const Route = createFileRoute("/reset-password")({
  validateSearch: z.object({
    token: z.string().optional(),
    error: z.string().optional(),
    welcome: z.coerce.string().optional(),
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const { token, error: linkError, welcome: welcomeFlag } = Route.useSearch();
  const welcome = welcomeFlag === "1";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < MIN_PASSWORD) {
      return setError(`It needs at least ${MIN_PASSWORD} characters.`);
    }
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true);
    const { error } = await authClient.resetPassword({ newPassword: password, token: token ?? "" });
    setBusy(false);
    if (error) {
      return setError(
        /token/i.test(error.message ?? "")
          ? "This link has been used or is out of date. Ask for a new one."
          : (error.message ?? "That didn't work. Please try again."),
      );
    }
    toast.success(
      welcome
        ? "You're all set. Sign in with your new password."
        : "Password changed. Sign in with your new one.",
    );
    await navigate({ to: "/sign-in", search: {} });
  }

  const usable = token && !linkError;

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-2xl">
            {welcome ? "Welcome! Choose your password" : "Choose a new password"}
          </CardTitle>
          <CardDescription>
            {!usable
              ? "This link has been used or is out of date."
              : welcome
                ? "You'll use it with your email to sign in. You can add a passkey afterwards."
                : "Every device you're signed in on will be signed out."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {usable ? (
            <form onSubmit={submit} className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="new-password">New password</Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <p className="text-muted-foreground text-sm">At least {MIN_PASSWORD} characters.</p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="confirm-password">New password again</Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
              <Button type="submit" size="lg" disabled={busy}>
                {welcome ? "Save my password" : "Save new password"}
              </Button>
            </form>
          ) : (
            <p className="text-sm">
              {welcome
                ? "Welcome links work once, within a week. Ask whoever invited you for a new one."
                : 'Reset links work once, within an hour. On the sign-in screen, tap "Forgot your password?" for a new one.'}
            </p>
          )}
          <Link to="/sign-in" search={{}} className="text-center text-sm underline">
            Back to sign in
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
