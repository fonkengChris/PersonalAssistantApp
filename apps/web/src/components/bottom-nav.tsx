import { Link } from "@tanstack/react-router";
import {
  CalendarDays,
  ListTodo,
  type LucideIcon,
  Receipt,
  Settings,
  Sun,
  Users,
} from "lucide-react";

const TABS: {
  to: "/" | "/week" | "/people" | "/todos" | "/bills" | "/settings";
  label: string;
  icon: LucideIcon;
}[] = [
  { to: "/", label: "Today", icon: Sun },
  { to: "/week", label: "Week", icon: CalendarDays },
  { to: "/people", label: "People", icon: Users },
  { to: "/todos", label: "To-dos", icon: ListTodo },
  { to: "/bills", label: "Bills", icon: Receipt },
  { to: "/settings", label: "Settings", icon: Settings },
];

/**
 * The main tabs, as a night-blue pill floating above the bottom edge. Screens leave room for it
 * with `pb-32` (see Page); anything else fixed to the bottom sits above `bottom-[5.25rem]`.
 */
export function BottomNav() {
  return (
    <nav
      aria-label="Main"
      className="pointer-events-none fixed inset-x-0 bottom-0 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
    >
      <ul className="bg-night border-night-edge shadow-night/25 pointer-events-auto mx-auto grid max-w-lg grid-cols-6 rounded-full border px-1.5 shadow-lg">
        {TABS.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link
              to={to}
              activeOptions={{ exact: to === "/" }}
              className="group focus-visible:outline-marigold-soft flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-full text-xs focus-visible:outline-2 focus-visible:-outline-offset-4"
              activeProps={{ className: "text-marigold-soft font-bold", "aria-current": "page" }}
              inactiveProps={{ className: "text-night-muted" }}
            >
              <span className="group-aria-[current=page]:bg-marigold-soft group-aria-[current=page]:text-night flex h-7 w-11 items-center justify-center rounded-full">
                <Icon className="size-5" aria-hidden />
              </span>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
