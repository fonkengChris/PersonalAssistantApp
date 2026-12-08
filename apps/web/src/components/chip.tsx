import type { ReactNode } from "react";

/** A toggle pill for filters and small choices. */
export function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex h-8 items-center gap-1 rounded-full border px-3 text-sm ${
        active ? "bg-primary text-primary-foreground border-transparent" : "hover:bg-muted"
      }`}
    >
      {children}
    </button>
  );
}
