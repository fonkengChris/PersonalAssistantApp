/** Money is integer pence everywhere (rule 10). These convert to and from what people type and read. */

const AMOUNT = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Parses an amount someone typed ("10.99", "£1,234.5", "45") into integer pence, working on the
 * digits as text so no floating point is involved. Returns null for anything else.
 */
export function parsePence(input: string): number | null {
  const cleaned = input.trim().replace(/^£\s*/, "").replace(/,/g, "");
  const normalised = cleaned.startsWith(".") ? `0${cleaned}` : cleaned;
  const m = AMOUNT.exec(normalised);
  if (!m) return null;
  const pounds = Number(m[1]);
  const pence = Number((m[2] ?? "").padEnd(2, "0"));
  const total = pounds * 100 + pence;
  return Number.isSafeInteger(total) ? total : null;
}

/** "£10.99". Whole amounts keep their pence ("£45.00") so a column of amounts lines up. */
export function formatPence(pence: number, currency = "GBP"): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(pence / 100);
}

/** Pence as an editable string without the symbol: 1099 -> "10.99". */
export function penceToInput(pence: number): string {
  return `${Math.trunc(pence / 100)}.${String(pence % 100).padStart(2, "0")}`;
}
