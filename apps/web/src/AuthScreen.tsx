import { type FormEvent, useState } from "react";
import { authClient, signIn, signUp } from "./auth-client";

type Mode = "sign-in" | "sign-up";

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passkeysSupported = typeof window !== "undefined" && "PublicKeyCredential" in window;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } =
      mode === "sign-in"
        ? await signIn.email({ email, password })
        : await signUp.email({ name, email, password });
    setBusy(false);
    if (error) setError(error.message ?? "Something went wrong. Please try again.");
  }

  async function signInWithPasskey() {
    setError(null);
    const result = await authClient.signIn.passkey();
    if (result?.error) setError("That passkey didn't work. Try your password instead.");
  }

  return (
    <main className="screen">
      <h1>Personal Assistant</h1>
      <p className="muted">
        {mode === "sign-in" ? "Welcome back." : "Create your account to get started."}
      </p>

      <form onSubmit={submit} className="stack">
        {mode === "sign-up" && (
          <label>
            Your name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoComplete="name"
            />
          </label>
        )}
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="username webauthn"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={12}
            autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          />
          {mode === "sign-up" && <span className="hint">At least 12 characters.</span>}
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {mode === "sign-in" ? "Sign in" : "Create account"}
        </button>
      </form>

      {mode === "sign-in" && passkeysSupported && (
        <button type="button" className="secondary" onClick={signInWithPasskey}>
          Sign in with a passkey
        </button>
      )}

      <button
        type="button"
        className="link"
        onClick={() => {
          setMode(mode === "sign-in" ? "sign-up" : "sign-in");
          setError(null);
        }}
      >
        {mode === "sign-in" ? "New here? Create an account" : "Already have an account? Sign in"}
      </button>
    </main>
  );
}
