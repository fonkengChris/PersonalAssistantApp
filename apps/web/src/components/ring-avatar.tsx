import { type DueStatus, dueStatus } from "@pa/shared";
import { cn } from "@/lib/utils";

/** One colour per circle, by the circle's place in your order (Inner, Close, Wider, Keep in touch). */
const CIRCLE_COLOURS = [
  "var(--circle-inner)",
  "var(--circle-close)",
  "var(--circle-wider)",
  "var(--circle-keep)",
];

const STATUS_WORDS: Record<DueStatus, string> = {
  not_due: "not due yet",
  due: "about due",
  overdue: "a little overdue",
  drifting: "it's been a long while",
};

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

/**
 * Someone's initials inside a ring that fills as their clock runs: full when they're due
 * (ratio 1), coloured by their circle.
 */
export function RingAvatar({
  name,
  ratio,
  circleRank,
  circleName,
  size = "lg",
}: {
  name: string;
  ratio: number;
  circleRank: number;
  circleName: string;
  size?: "lg" | "md";
}) {
  const filled = Math.min(1, Math.max(0, ratio)) * 100;
  const colour = CIRCLE_COLOURS[circleRank % CIRCLE_COLOURS.length];
  return (
    <span
      role="img"
      aria-label={`${circleName}, ${STATUS_WORDS[dueStatus(ratio)]}`}
      className={cn(
        "grid shrink-0 place-items-center rounded-full",
        size === "lg" ? "size-[68px]" : "size-12",
      )}
      style={{ background: `conic-gradient(${colour} ${filled}%, var(--ring-track) 0)` }}
    >
      <span
        aria-hidden
        className={cn(
          "bg-card font-heading grid place-items-center rounded-full font-extrabold",
          size === "lg" ? "size-14 text-[1.375rem]" : "size-[38px] text-base",
        )}
      >
        {initials(name)}
      </span>
    </span>
  );
}
