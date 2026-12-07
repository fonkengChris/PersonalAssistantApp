import { useEffect, useState } from "react";
import { api } from "./api";

export function App() {
  const [message, setMessage] = useState<string>("Connecting to the server…");

  useEffect(() => {
    api.hello
      .$get()
      .then((res) => res.json())
      .then((data) => setMessage(data.message))
      .catch(() => setMessage("Couldn't reach the server. Is it running?"));
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem" }}>
      <h1>Personal Assistant</h1>
      <p>{message}</p>
    </main>
  );
}
