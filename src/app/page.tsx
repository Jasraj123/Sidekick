import { HudShell } from "@/components/hud/HudShell";
import { isCalendarConnected } from "@/lib/calendar";
import { resolveSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await resolveSession();
  const calendarConnected = await isCalendarConnected(session);

  return (
    <HudShell
      firstName={session.mode === "user" ? session.firstName : null}
      calendarConnected={calendarConnected}
    />
  );
}
