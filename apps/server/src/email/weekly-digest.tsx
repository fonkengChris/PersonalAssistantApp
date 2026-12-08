import { changePhrase, formatPence, type IsoDate } from "@pa/shared";
import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";

export type DigestBill = {
  name: string;
  accountName: string;
  dueOn: IsoDate;
  amountPence: number;
  currency: string;
  previousAmountPence: number | null;
  manual: boolean;
  covered: boolean;
};

export type DigestPayday = {
  on: IsoDate;
  /** The payday after it: the plan covers bills up to then. */
  until: IsoDate;
  accounts: { name: string; totalPence: number; covered: boolean }[];
};

export type DigestPeople = {
  calls: number;
  texts: number;
  /** Upcoming slots this week with the people planned in them. */
  slots: { on: IsoDate; time: string; people: { name: string; mode: "call" | "text" }[] }[];
  occasions: { name: string; what: "birthday" | "anniversary"; on: IsoDate }[];
};

export type DigestData = {
  firstName: string;
  today: IsoDate;
  from: IsoDate;
  to: IsoDate;
  bills: DigestBill[];
  totalPence: number;
  payday: DigestPayday | null;
  /** Null when there are no people in the app yet. */
  people: DigestPeople | null;
};

export type DigestLinks = {
  week: string;
  bills: string;
  payday: string;
  settings: string;
  unsubscribe: string;
};

const day = (iso: IsoDate) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
/** "Mon 21 Dec" (no comma, whatever the ICU version prefers). */
const shortDay = (iso: IsoDate) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).formatToParts(new Date(`${iso}T00:00:00Z`));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")}`;
};
const weekdayName = (iso: IsoDate) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

/** The subject line: what matters most, first. */
export function digestSubject(d: DigestData): string {
  const n = d.bills.length;
  const bills =
    n === 0 ? "nothing leaving" : `${n} bill${n === 1 ? "" : "s"}, ${formatPence(d.totalPence)}`;
  const catchUps = d.people ? d.people.calls + d.people.texts : 0;
  const parts = [
    d.payday ? `payday ${weekdayName(d.payday.on)}` : "",
    catchUps ? `${catchUps} catch-up${catchUps === 1 ? "" : "s"}` : "",
    bills,
  ].filter(Boolean);
  return `Your week ahead: ${parts.join(", ")}`;
}

const text = { fontSize: "15px", lineHeight: "22px", color: "#18181b", margin: "0 0 12px" };
const muted = { ...text, color: "#71717a", fontSize: "13px" };
const row = { fontSize: "15px", lineHeight: "22px", margin: "0", color: "#18181b" };

export function WeeklyDigest({ data, links }: { data: DigestData; links: DigestLinks }) {
  const preview =
    data.bills.length === 0
      ? "Nothing leaves your accounts this week."
      : `${formatPence(data.totalPence)} leaves your accounts this week.`;
  return (
    <Html lang="en-GB">
      <Head />
      <Preview>{preview}</Preview>
      <Body
        style={{
          backgroundColor: "#fafafa",
          fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
        }}
      >
        <Container
          style={{
            maxWidth: "520px",
            margin: "0 auto",
            padding: "24px",
            backgroundColor: "#ffffff",
          }}
        >
          <Heading as="h1" style={{ fontSize: "22px", margin: "0 0 8px", color: "#18181b" }}>
            Your week ahead
          </Heading>
          <Text style={text}>
            Hi {data.firstName}, here's what's coming up from {shortDay(data.from)} to{" "}
            {shortDay(data.to)}.
          </Text>

          {data.payday && (
            <Section
              style={{
                backgroundColor: "#fef3c7",
                borderRadius: "8px",
                padding: "12px 16px",
                margin: "8px 0 16px",
              }}
            >
              <Text style={{ ...text, fontWeight: 600 }}>Payday is {day(data.payday.on)}</Text>
              <Text style={text}>To cover your bills until {day(data.payday.until)}, move:</Text>
              {data.payday.accounts.map((a) => (
                <Text key={a.name} style={row}>
                  {a.name}: <strong>{formatPence(a.totalPence)}</strong>
                  {a.covered ? " (already covered)" : ""}
                </Text>
              ))}
              <Text style={{ ...muted, margin: "12px 0 0" }}>
                <Link href={links.payday}>Open the payday plan</Link> to tick accounts off as you
                go.
              </Text>
            </Section>
          )}

          {data.people && <PeopleSection people={data.people} link={links.week} />}

          <Heading as="h2" style={{ fontSize: "17px", margin: "16px 0 8px", color: "#18181b" }}>
            Leaving this week
          </Heading>
          {data.bills.length === 0 ? (
            <Text style={text}>Nothing leaves your accounts this week. Enjoy the quiet.</Text>
          ) : (
            <>
              {data.bills.map((b) => (
                <Section key={`${b.name}-${b.dueOn}`} style={{ margin: "0 0 10px" }}>
                  <Text style={row}>
                    <strong>{b.name}</strong>: {formatPence(b.amountPence, b.currency)}
                    {b.previousAmountPence !== null &&
                      ` (${changePhrase(b.amountPence, b.previousAmountPence, b.currency)})`}
                  </Text>
                  <Text style={{ ...muted, margin: "0" }}>
                    {shortDay(b.dueOn)} from {b.accountName}
                    {b.manual ? ", one you pay yourself" : ""}
                    {b.covered ? ", covered" : ""}
                  </Text>
                </Section>
              ))}
              <Text style={{ ...text, marginTop: "12px" }}>
                <strong>{formatPence(data.totalPence)}</strong> in all.{" "}
                <Link href={links.bills}>See your bills</Link>
              </Text>
            </>
          )}

          <Hr style={{ borderColor: "#e4e4e7", margin: "24px 0 12px" }} />
          <Text style={muted}>
            You get this every Sunday evening, as a backup to notifications.{" "}
            <Link href={links.settings}>Email preferences</Link> ·{" "}
            <Link href={links.unsubscribe}>Unsubscribe</Link>
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

const OCCASION = { birthday: "birthday", anniversary: "anniversary" } as const;

function PeopleSection({ people, link }: { people: DigestPeople; link: string }) {
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    people.calls ? count(people.calls, "call", "calls") : "",
    people.texts ? count(people.texts, "message", "messages") : "",
  ].filter(Boolean);
  return (
    <>
      <Heading as="h2" style={{ fontSize: "17px", margin: "16px 0 8px", color: "#18181b" }}>
        Your people this week
      </Heading>
      {people.occasions.map((o) => (
        <Text key={`${o.name}-${o.what}`} style={{ ...text, fontWeight: 600 }}>
          {o.name}'s {OCCASION[o.what]} is on {day(o.on)}.
        </Text>
      ))}
      {people.slots.length === 0 ? (
        <Text style={text}>
          Nobody's due in your slots this week. Everyone's had a catch-up recently, which is lovely.
        </Text>
      ) : (
        <>
          <Text style={text}>{parts.join(" and ")}, spread across your slots:</Text>
          {people.slots.map((s) => (
            <Section key={`${s.on}-${s.time}`} style={{ margin: "0 0 10px" }}>
              <Text style={row}>
                <strong>
                  {shortDay(s.on)}, {s.time}
                </strong>
              </Text>
              <Text style={{ ...muted, margin: "0" }}>
                {s.people
                  .map((p) => `${p.name} (${p.mode === "call" ? "call" : "message"})`)
                  .join(", ")}
              </Text>
            </Section>
          ))}
          <Text style={{ ...text, marginTop: "12px" }}>
            <Link href={link}>See the week's plan</Link>, where you can move or swap anyone.
          </Text>
        </>
      )}
    </>
  );
}
