import { redirect } from "next/navigation";
import { getStudentSession } from "@/lib/auth";
import { getAccountLock } from "@/lib/course";
import { getPortalData } from "@/actions/student";
import { getStudentResources } from "@/actions/resources";
import { getStudentLibrary } from "@/actions/library";
import { getStudentMeetings } from "@/actions/meetings";
import AccountLocked from "../login/AccountLocked";
import PortalClient from "./PortalClient";

export const dynamic = "force-dynamic";

function firstParam(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function PortalPage({
  searchParams,
}: {
  searchParams: Promise<{ batch?: string | string[] }>;
}) {
  const studentId = await getStudentSession();
  if (studentId === null) {
    redirect("/login");
  }
  // A student deactivated (or fee-locked) after logging in loses access on the next load.
  const lock = await getAccountLock(studentId);
  if (lock) return <AccountLocked lock={lock} signedIn />;

  const [data, resources, library, meetings] = await Promise.all([
    // ?batch=<id> comes from the batch switcher; anything invalid falls back
    // to the student's newest batch inside getPortalData.
    getPortalData(Number(firstParam((await searchParams).batch)) || null),
    // The Tools tab must never be able to take the whole portal down.
    getStudentResources().catch((e) => {
      console.error("[portal] tools load failed:", e);
      return { tools: [], history: [], helpVideo: null };
    }),
    // Same for the Library: an empty shelf, never a broken portal.
    getStudentLibrary().catch((e) => {
      console.error("[portal] library load failed:", e);
      return { playlists: [], videos: [] };
    }),
    // Fails (and shows an empty Book Meeting tab) until migrations/009_one_to_one.sql is applied.
    getStudentMeetings().catch((e) => {
      console.error("[portal] meetings load failed:", e);
      return { name: "", idea: null, tutors: [], upcoming: [], past: [] };
    }),
  ]);
  return <PortalClient data={data} resources={resources} library={library} meetings={meetings} />;
}
