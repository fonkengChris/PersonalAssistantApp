import type { ReactNode } from "react";

/** Standard screen frame: a title, optional intro, then content. */
export function Page({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children?: ReactNode;
}) {
  return (
    <main className="mx-auto grid max-w-lg gap-4 px-4 pt-6 pb-24">
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {intro && <p className="text-muted-foreground">{intro}</p>}
      </header>
      {children}
    </main>
  );
}

/** Gentle placeholder for screens with nothing to show yet. */
export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
      {children}
    </div>
  );
}
