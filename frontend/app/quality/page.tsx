import AppShell from "@/components/AppShell";
import Evidence from "@/components/Evidence";

export const metadata = { title: "أدلة الجودة | KASIT Archive" };
export default function Quality() {
  return (
    <AppShell>
      <Evidence />
    </AppShell>
  );
}
