import { Chip } from "@/components/chip";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { setThemeChoice, type ThemeChoice, useThemeChoice } from "@/lib/theme";

const CHOICES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Match my phone" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** Light or dark, on this device. */
export function AppearanceCard() {
  const choice = useThemeChoice();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
        <CardDescription>Light or dark, on this device.</CardDescription>
      </CardHeader>
      <CardContent>
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="sr-only">Theme</legend>
          {CHOICES.map((c) => (
            <Chip key={c.value} active={choice === c.value} onClick={() => setThemeChoice(c.value)}>
              {c.label}
            </Chip>
          ))}
        </fieldset>
      </CardContent>
    </Card>
  );
}
