import { notFound } from "next/navigation";
import { Suspense } from "react";
import AppShell from "@/components/AppShell";
import Workspace from "@/components/Workspace";
const areas = [
  "overview",
  "quality",
  "courses",
  "committees",
  "tasks",
  "reports",
  "activity",
  "guide",
  "folders",
];
export function generateStaticParams() {
  return areas.map((area) => ({ area }));
}
async function Area({ params }: PageProps<"/[area]">) {
  const { area } = await params;
  if (!areas.includes(area)) notFound();
  return <Workspace key={area} area={area} />;
}
export default function Page(props: PageProps<"/[area]">) {
  return (
    <AppShell>
      <Suspense>
        <Area {...props} />
      </Suspense>
    </AppShell>
  );
}
