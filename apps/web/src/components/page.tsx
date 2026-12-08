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
    <main className="mx-auto grid max-w-lg gap-5 px-5 pt-8 pb-32">
      <header className="grid gap-1.5">
        <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.02em]">{title}</h1>
        {intro && <p className="text-muted-foreground text-base">{intro}</p>}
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
