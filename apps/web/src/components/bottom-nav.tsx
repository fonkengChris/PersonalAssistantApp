import { Link } from "@tanstack/react-router";
import { CalendarDays, type LucideIcon, Receipt, Settings, Sun, Users } from "lucide-react";

const TABS: {
  to: "/" | "/week" | "/people" | "/bills" | "/settings";
  label: string;
  icon: LucideIcon;
}[] = [
  { to: "/", label: "Today", icon: Sun },
  { to: "/week", label: "This week", icon: CalendarDays },
  { to: "/people", label: "People", icon: Users },
  { to: "/bills", label: "Bills", icon: Receipt },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function BottomNav() {
  return (
    <nav
      aria-label="Main"
      className="bg-background/95 supports-[backdrop-filter]:bg-background/80 fixed inset-x-0 bottom-0 border-t backdrop-blur pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-5">
        {TABS.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link
              to={to}
              activeOptions={{ exact: to === "/" }}
              className="text-muted-foreground flex min-h-14 flex-col items-center justify-center gap-1 text-xs"
              activeProps={{ className: "text-foreground font-medium", "aria-current": "page" }}
            >
              <Icon className="size-5" aria-hidden />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
