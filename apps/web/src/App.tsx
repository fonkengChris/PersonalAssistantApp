import { AuthScreen } from "./AuthScreen";
import { useSession } from "./auth-client";
import { Home } from "./Home";

/** Gate: nothing but the sign-in screen is reachable without a session. */
export function App() {
  const { data: session, isPending } = useSession();

  if (isPending) {
    return (
      <main className="screen">
        <p className="muted">Loading…</p>
      </main>
    );
  }

  return session ? <Home name={session.user.name} /> : <AuthScreen />;
}
