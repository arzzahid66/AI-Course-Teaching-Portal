import "server-only";
import { sql } from "@/lib/db";
import { iso, isoOrNull } from "@/lib/course";

// ===========================================================================
// 1:1 meetings — tutors publish weekly hours, students book one slot.
//
// All times are Pakistan time (Asia/Karachi, UTC+5, no daylight saving), so a
// fixed "+05:00" offset is exact and no timezone library is needed.
//
// Types live here, not in src/actions/meetings.ts, because a "use server"
// module may only export async functions.
// ===========================================================================

const PK_OFFSET = "+05:00";
const DAY_MS = 86_400_000;

export type TutorRow = {
  id: number;
  name: string;
  title: string | null;
  email: string | null;
  bio: string | null;
  strengths: string | null;
  meet_link: string | null;
  calendly_url: string | null;
  slot_minutes: number;
  buffer_minutes: number;
  book_ahead_days: number;
  min_notice_hours: number;
  max_per_week: number;
  cancel_notice_hours: number;
  is_active: boolean;
  sort_order: number;
};

export type AvailabilityRow = {
  id: number;
  tutor_id: number;
  weekday: number; // 0 = Sunday
  start_time: string; // "HH:MM"
  end_time: string;
};

export type TimeOffRow = { id: number; tutor_id: number; off_date: string; note: string | null };

export type MeetingStatus = "booked" | "cancelled" | "completed" | "no_show";

export type MeetingRow = {
  id: number;
  tutor_id: number;
  tutor_name: string;
  student_id: number;
  student_name: string;
  student_email: string | null;
  start_at: string;
  end_at: string;
  idea_title: string;
  problem: string;
  reason: string;
  searched_where: string | null;
  status: MeetingStatus;
  tutor_notes: string | null;
  cancelled_by: string | null;
  created_at: string;
  cancelled_at: string | null;
};

export type IdeaRow = { title: string; description: string | null; updated_at: string };

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------

function toTutor(r: Record<string, unknown>): TutorRow {
  return {
    id: Number(r.id),
    name: String(r.name),
    title: (r.title as string) ?? null,
    email: (r.email as string) ?? null,
    bio: (r.bio as string) ?? null,
    strengths: (r.strengths as string) ?? null,
    meet_link: (r.meet_link as string) ?? null,
    calendly_url: (r.calendly_url as string) ?? null,
    slot_minutes: Number(r.slot_minutes),
    buffer_minutes: Number(r.buffer_minutes),
    book_ahead_days: Number(r.book_ahead_days),
    min_notice_hours: Number(r.min_notice_hours),
    max_per_week: Number(r.max_per_week),
    cancel_notice_hours: Number(r.cancel_notice_hours),
    is_active: Boolean(r.is_active),
    sort_order: Number(r.sort_order),
  };
}

export async function loadTutors(activeOnly: boolean): Promise<TutorRow[]> {
  const rows = (await sql`
    SELECT * FROM tutors
    WHERE (${activeOnly}::boolean = false OR is_active)
    ORDER BY sort_order ASC, id ASC
  `) as Record<string, unknown>[];
  return rows.map(toTutor);
}

export async function loadTutor(id: number): Promise<TutorRow | null> {
  const rows = (await sql`SELECT * FROM tutors WHERE id = ${id}`) as Record<string, unknown>[];
  return rows[0] ? toTutor(rows[0]) : null;
}

export async function loadAvailability(tutorId?: number): Promise<AvailabilityRow[]> {
  const rows = (await sql`
    SELECT id, tutor_id, weekday,
           to_char(start_time, 'HH24:MI') AS start_time,
           to_char(end_time, 'HH24:MI')   AS end_time
    FROM tutor_availability
    WHERE (${tutorId ?? null}::int IS NULL OR tutor_id = ${tutorId ?? null}::int)
    ORDER BY tutor_id, weekday, start_time
  `) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    tutor_id: Number(r.tutor_id),
    weekday: Number(r.weekday),
    start_time: String(r.start_time),
    end_time: String(r.end_time),
  }));
}

export async function loadTimeOff(tutorId?: number): Promise<TimeOffRow[]> {
  const rows = (await sql`
    SELECT id, tutor_id, to_char(off_date, 'YYYY-MM-DD') AS off_date, note
    FROM tutor_time_off
    WHERE (${tutorId ?? null}::int IS NULL OR tutor_id = ${tutorId ?? null}::int)
      AND off_date >= (now() AT TIME ZONE 'Asia/Karachi')::date
    ORDER BY off_date
  `) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    tutor_id: Number(r.tutor_id),
    off_date: String(r.off_date),
    note: (r.note as string) ?? null,
  }));
}

export async function loadMeetings(opts: {
  studentId?: number;
  tutorId?: number;
  /** Only meetings that end after this moment. */
  endAfter?: Date;
  limit?: number;
}): Promise<MeetingRow[]> {
  const rows = (await sql`
    SELECT m.*, t.name AS tutor_name, s.name AS student_name, s.email AS student_email
    FROM meetings m
    JOIN tutors t ON t.id = m.tutor_id
    JOIN students s ON s.id = m.student_id
    WHERE (${opts.studentId ?? null}::int IS NULL OR m.student_id = ${opts.studentId ?? null}::int)
      AND (${opts.tutorId ?? null}::int IS NULL OR m.tutor_id = ${opts.tutorId ?? null}::int)
      AND (${opts.endAfter?.toISOString() ?? null}::timestamptz IS NULL
           OR m.end_at > ${opts.endAfter?.toISOString() ?? null}::timestamptz)
    ORDER BY m.start_at DESC
    LIMIT ${opts.limit ?? 500}
  `) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    tutor_id: Number(r.tutor_id),
    tutor_name: String(r.tutor_name),
    student_id: Number(r.student_id),
    student_name: String(r.student_name),
    student_email: (r.student_email as string) ?? null,
    start_at: iso(r.start_at),
    end_at: iso(r.end_at),
    idea_title: String(r.idea_title),
    problem: String(r.problem),
    reason: String(r.reason),
    searched_where: (r.searched_where as string) ?? null,
    status: r.status as MeetingStatus,
    tutor_notes: (r.tutor_notes as string) ?? null,
    cancelled_by: (r.cancelled_by as string) ?? null,
    created_at: iso(r.created_at),
    cancelled_at: isoOrNull(r.cancelled_at),
  }));
}

/** Booked windows of one tutor that end in the future (anyone's). */
export async function loadBookedWindows(
  tutorId: number
): Promise<{ student_id: number; start_at: string; end_at: string }[]> {
  const rows = (await sql`
    SELECT student_id, start_at, end_at FROM meetings
    WHERE tutor_id = ${tutorId} AND status = 'booked' AND end_at > now()
  `) as Record<string, unknown>[];
  return rows.map((r) => ({
    student_id: Number(r.student_id),
    start_at: iso(r.start_at),
    end_at: iso(r.end_at),
  }));
}

/** How many meetings (not cancelled) a student has with a tutor, keyed by week. */
export async function loadWeekUsage(studentId: number, tutorId: number): Promise<Map<string, number>> {
  const rows = (await sql`
    SELECT start_at FROM meetings
    WHERE student_id = ${studentId} AND tutor_id = ${tutorId}
      AND status <> 'cancelled'
      AND start_at > now() - interval '8 days'
  `) as Record<string, unknown>[];
  const map = new Map<string, number>();
  for (const r of rows) {
    const k = weekKey(new Date(iso(r.start_at)));
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}

export async function loadIdea(studentId: number): Promise<IdeaRow | null> {
  const rows = (await sql`
    SELECT title, description, updated_at FROM student_ideas WHERE student_id = ${studentId}
  `) as Record<string, unknown>[];
  const r = rows[0];
  return r
    ? { title: String(r.title), description: (r.description as string) ?? null, updated_at: iso(r.updated_at) }
    : null;
}

// ---------------------------------------------------------------------------
// Time helpers (Pakistan time)
// ---------------------------------------------------------------------------

/** "YYYY-MM-DD" of a moment, in Pakistan time. */
export function pkDate(d: Date): string {
  return new Date(d.getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
}

/** Weekday (0 = Sunday) of a "YYYY-MM-DD". */
function weekdayOf(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay();
}

function addDays(ymd: string, days: number): string {
  return new Date(new Date(`${ymd}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday ("YYYY-MM-DD") of the Mon–Sun week a moment falls in, Pakistan time. */
export function weekKey(d: Date): string {
  const ymd = pkDate(d);
  return addDays(ymd, -((weekdayOf(ymd) + 6) % 7));
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function atPk(ymd: string, minutes: number): Date {
  const h = String(Math.floor(minutes / 60)).padStart(2, "0");
  const m = String(minutes % 60).padStart(2, "0");
  return new Date(`${ymd}T${h}:${m}:00${PK_OFFSET}`);
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

/**
 * free    — can be booked
 * booked  — another student holds it (locked)
 * mine    — this student holds it
 * limit   — free, but this student already used their meetings for that week
 */
export type SlotState = "free" | "booked" | "mine" | "limit";

export type Slot = { start_at: string; end_at: string; state: SlotState };

/**
 * Every slot of a tutor from now + min notice to `book_ahead_days` ahead.
 * Each availability window is cut into `slot_minutes` pieces with
 * `buffer_minutes` between them. Days in time-off are skipped.
 */
export function generateSlots(input: {
  tutor: TutorRow;
  availability: AvailabilityRow[];
  timeOff: TimeOffRow[];
  booked: { student_id: number; start_at: string; end_at: string }[];
  studentId: number | null;
  weekUsage?: Map<string, number>;
  now?: Date;
}): Slot[] {
  const { tutor, availability, timeOff, booked, studentId, weekUsage } = input;
  const now = input.now ?? new Date();
  const earliest = now.getTime() + tutor.min_notice_hours * 3_600_000;
  const offDays = new Set(timeOff.map((t) => t.off_date));
  const step = tutor.slot_minutes + Math.max(0, tutor.buffer_minutes);
  const windows = booked.map((b) => ({
    student_id: b.student_id,
    s: new Date(b.start_at).getTime(),
    e: new Date(b.end_at).getTime(),
  }));

  const slots: Slot[] = [];
  const today = pkDate(now);
  for (let i = 0; i <= tutor.book_ahead_days; i++) {
    const ymd = addDays(today, i);
    if (offDays.has(ymd)) continue;
    const wd = weekdayOf(ymd);
    for (const a of availability) {
      if (a.weekday !== wd || tutor.slot_minutes <= 0) continue;
      const end = minutesOf(a.end_time);
      for (let t = minutesOf(a.start_time); t + tutor.slot_minutes <= end; t += step) {
        const start = atPk(ymd, t);
        const s = start.getTime();
        const e = s + tutor.slot_minutes * 60_000;
        const hit = windows.find((w) => w.s < e && w.e > s);
        let state: SlotState;
        if (hit) state = hit.student_id === studentId ? "mine" : "booked";
        else if (s < earliest) continue;
        else if (weekUsage && (weekUsage.get(weekKey(start)) ?? 0) >= tutor.max_per_week) state = "limit";
        else state = "free";
        slots.push({ start_at: start.toISOString(), end_at: new Date(e).toISOString(), state });
      }
    }
  }
  slots.sort((x, y) => x.start_at.localeCompare(y.start_at));
  return slots;
}

/** True when a Postgres error is one of the meeting no-overlap constraints. */
export function meetingOverlapError(e: unknown): "tutor" | "student" | null {
  const err = e as { code?: string; message?: string; constraint?: string };
  const text = `${err?.constraint ?? ""} ${err?.message ?? ""}`;
  if (text.includes("meeting_student_no_overlap")) return "student";
  if (err?.code === "23P01" || text.includes("meeting_tutor_no_overlap")) return "tutor";
  return null;
}

/** A Google Calendar "add event" link (no API, just a pre-filled template URL). */
export function googleCalendarUrl(opts: {
  title: string;
  start: string;
  end: string;
  details: string;
  location?: string | null;
}): string {
  const f = (d: string) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: opts.title,
    dates: `${f(opts.start)}/${f(opts.end)}`,
    details: opts.details,
  });
  if (opts.location) p.set("location", opts.location);
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

// ---------------------------------------------------------------------------
// View models
// ---------------------------------------------------------------------------

/** A tutor as the student sees them: no email, plus their slots. */
export type StudentTutorView = {
  id: number;
  name: string;
  title: string | null;
  bio: string | null;
  strengths: string[];
  calendly_url: string | null;
  slot_minutes: number;
  max_per_week: number;
  slots: Slot[];
};

export type StudentMeetingView = MeetingRow & {
  /** Only on a booked meeting. */
  meet_link: string | null;
  can_cancel: boolean;
};

export type StudentMeetingsData = {
  name: string;
  idea: IdeaRow | null;
  tutors: StudentTutorView[];
  upcoming: StudentMeetingView[];
  past: StudentMeetingView[];
};

export type MeetingsBoard = {
  tutors: TutorRow[];
  availability: AvailabilityRow[];
  timeOff: TimeOffRow[];
  meetings: MeetingRow[];
};

export const EMPTY_MEETINGS_BOARD: MeetingsBoard = { tutors: [], availability: [], timeOff: [], meetings: [] };

export function splitStrengths(s: string | null): string[] {
  return (s ?? "")
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}
