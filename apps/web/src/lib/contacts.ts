/**
 * The Contact Picker API (`navigator.contacts.select`): Android Chrome only, so always
 * feature-detect and fall back to adding people by hand.
 */

type PickedContact = { name?: string[]; tel?: string[] };
type ContactsManager = {
  select(props: ("name" | "tel")[], options?: { multiple?: boolean }): Promise<PickedContact[]>;
};

const manager = (): ContactsManager | undefined =>
  (navigator as Navigator & { contacts?: ContactsManager }).contacts;

export function canPickContacts(): boolean {
  return typeof window !== "undefined" && typeof manager()?.select === "function";
}

/** One picked contact: a name and every number saved for them. */
export type Picked = { name: string; numbers: string[] };

/** Opens the phone's contact list. Resolves to [] if the person backs out. */
export async function pickContacts(): Promise<Picked[]> {
  const contacts = manager();
  if (!contacts) return [];
  const picked = await contacts.select(["name", "tel"], { multiple: true });
  return picked
    .map((c) => ({
      name: (c.name?.find((n) => n.trim()) ?? "").trim(),
      numbers: [...new Set((c.tel ?? []).map((t) => t.trim()).filter(Boolean))],
    }))
    .filter((c) => c.name || c.numbers.length > 0)
    .map((c) => ({ ...c, name: c.name || (c.numbers[0] ?? "") }));
}
