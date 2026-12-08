import { useEffect, useState } from "react";
import { api } from "./api";
import { authClient, signOut } from "./auth-client";

type Circle = { id: string; name: string; defaultRhythmDays: number; defaultMode: string };

export function Home({ name }: { name: string }) {
  const [circles, setCircles] = useState<Circle[] | null>(null);
  const [passkeyMessage, setPasskeyMessage] = useState<string | null>(null);

  useEffect(() => {
    api.circles
      .$get()
      .then((res) => (res.ok ? res.json() : []))
      .then(setCircles)
      .catch(() => setCircles([]));
  }, []);

  async function addPasskey() {
    setPasskeyMessage(null);
    const result = await authClient.passkey.addPasskey({
      name: navigator.platform || "This device",
    });
    setPasskeyMessage(
      result?.error
        ? "The passkey wasn't saved. You can try again any time."
        : "Passkey saved. Next time you can sign in without your password.",
    );
  }

  return (
    <main className="screen">
      <h1>Hello, {name}</h1>
      <p className="muted">You're signed in. The real screens arrive in Stage 3.</p>

      <section className="stack">
        <h2>Your circles</h2>
        {circles === null ? (
          <p className="muted">Loading…</p>
        ) : (
          <ul>
            {circles.map((c) => (
              <li key={c.id}>
                {c.name}: every {c.defaultRhythmDays} days by {c.defaultMode}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="stack">
        <h2>This device</h2>
        <button type="button" className="secondary" onClick={addPasskey}>
          Add a passkey on this device
        </button>
        {passkeyMessage && <p role="status">{passkeyMessage}</p>}
      </section>

      <button type="button" className="link" onClick={() => signOut()}>
        Sign out
      </button>
    </main>
  );
}
