"use server";

import { revalidatePath } from "next/cache";
import { sql } from "@/lib/db";
import { assertAdmin, requireStudentId } from "@/lib/auth";
import {
  generateSlots,
  googleCalendarUrl,
  loadAvailability,
  loadBookedWindows,
  loadIdea,
  loadMeetings,
  loadTimeOff,
  loadTutor,
  loadTutors,
  loadWeekUsage,
  meetingOverlapError,
  splitStrengths,
  type MeetingRow,
  type MeetingsBoard,
  type StudentMeetingView,
  type StudentMeetingsData,
  type TutorRow,
} from "@/lib/meetings";
import { notifyAdmin, notifyStudent } from "@/lib/pushNotifications";
import {
  adminUrl,
  fmtClassTime,
  queueEmailTo,
  queueStudentEmail,
  type EmailMessage,
} from "@/lib/email";
import { normalizeUrl } from "@/lib/constants";

type Result = { error?: string };

function text(formData: FormData, key: string, max: number): string {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

function int(formData: FormData, key: string, fallback: number, min: number, max: number): number {
  const n = Number(formData.get(key));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// ===========================================================================
// STUDENT
// ===========================================================================

export async function getStudentMeetings(): Promise<StudentMeetingsData> {
  const studentId = await requireStudentId();
  const now = new Date();

  const [student, idea, tutors, availability, timeOff, mine] = await Promise.all([
    sql`SELECT name FROM students WHERE id = ${studentId}` as Promise<Record<string, unknown>[]>,
    loadIdea(studentId),
    loadTutors(true),
    loadAvailability(),
    loadTimeOff(),
    loadMeetings({ studentId, limit: 50 }),
  ]);

  const tutorViews = await Promise.all(
    tutors.map(async (t) => {
      const [booked, weekUsage] = await Promise.all([
        loadBookedWindows(t.id),
        loadWeekUsage(studentId, t.id),
      ]);
      return {
        id: t.id,
        name: t.name,
        title: t.title,
        bio: t.bio,
        strengths: splitStrengths(t.strengths),
        calendly_url: t.calendly_url ? normalizeUrl(t.calendly_url) : null,
        slot_minutes: t.slot_minutes,
        max_per_week: t.max_per_week,
        slots: generateSlots({
          tutor: t,
          availability: availability.filter((a) => a.tutor_id === t.id),
          timeOff: timeOff.filter((o) => o.tutor_id === t.id),
          booked,
          studentId,
          weekUsage,
          now,
        }),
      };
    })
  );

  const tutorById = new Map(tutors.map((t) => [t.id, t]));
  const view = (m: MeetingRow): StudentMeetingView => {
    const t = tutorById.get(m.tutor_id);
    const cancelBy = new Date(m.start_at).getTime() - (t?.cancel_notice_hours ?? 0) * 3_600_000;
    return {
      ...m,
      meet_link: m.status === "booked" && t?.meet_link ? normalizeUrl(t.meet_link) : null,
      can_cancel: m.status === "booked" && now.getTime() < cancelBy,
    };
  };

  const upcoming = mine
    .filter((m) => m.status === "booked" && new Date(m.end_at) > now)
    .sort((a, b) => a.start_at.localeCompare(b.start_at))
    .map(view);
  const past = mine.filter((m) => !(m.status === "booked" && new Date(m.end_at) > now)).map(view);

  return {
    name: String(student[0]?.name ?? ""),
    idea,
    tutors: tutorViews,
    upcoming,
    past,
  };
}

export async function saveMyIdea(formData: FormData): Promise<Result> {
  const studentId = await requireStudentId();
  const title = text(formData, "title", 150);
  const description = text(formData, "description", 2000);
  if (title.length < 3) return { error: "Give your idea a short title (at least 3 characters)." };
  await sql`
    INSERT INTO student_ideas (student_id, title, description, updated_at)
    VALUES (${studentId}, ${title}, ${description || null}, now())
    ON CONFLICT (student_id) DO UPDATE
      SET title = EXCLUDED.title, description = EXCLUDED.description, updated_at = now()
  `;
  revalidatePath("/portal");
  return {};
}

function meetingSections(m: {
  idea_title: string;
  problem: string;
  reason: string;
  searched_where: string | null;
}) {
  return [
    { title: "Project idea", lines: [m.idea_title] },
    { title: "The problem", lines: [m.problem] },
    { title: "Why help is needed / what is confusing", lines: [m.reason] },
    { title: "Already searched", lines: [m.searched_where || "Not given"] },
  ];
}

function whenLabel(start: string, minutes: number): string {
  return `${fmtClassTime(start)} (${minutes} min, Pakistan time)`;
}

export async function bookMeeting(formData: FormData): Promise<Result> {
  const studentId = await requireStudentId();
  const tutorId = Number(formData.get("tutor_id"));
  const startRaw = String(formData.get("start_at") ?? "");
  const problem = text(formData, "problem", 3000);
  const reason = text(formData, "reason", 3000);
  const sources = formData
    .getAll("searched")
    .map((v) => String(v).trim())
    .filter(Boolean)
    .slice(0, 12);
  const other = text(formData, "searched_other", 300);
  const searched = [...sources, other].filter(Boolean).join(", ");

  if (problem.length < 10) return { error: "Describe the actual problem (at least a sentence)." };
  if (reason.length < 10) return { error: "Tell your tutor why you need help / what is confusing you." };
  if (!searched) return { error: "Tell your tutor where you already searched." };

  const idea = await loadIdea(studentId);
  if (!idea) return { error: "Write your project idea first." };

  const tutor = await loadTutor(tutorId);
  if (!tutor || !tutor.is_active) return { error: "Pick a tutor." };

  const start = new Date(startRaw);
  if (Number.isNaN(start.getTime())) return { error: "Pick a time slot." };

  // Re-build the tutor's slots on the server: the slot must still exist, be
  // free, and be inside this student's weekly limit. Never trust the browser.
  const [availability, timeOff, booked, weekUsage] = await Promise.all([
    loadAvailability(tutorId),
    loadTimeOff(tutorId),
    loadBookedWindows(tutorId),
    loadWeekUsage(studentId, tutorId),
  ]);
  const slot = generateSlots({ tutor, availability, timeOff, booked, studentId, weekUsage }).find(
    (s) => new Date(s.start_at).getTime() === start.getTime()
  );
  if (!slot) return { error: "That time is no longer available. Pick another slot." };
  if (slot.state === "booked") return { error: "Someone just booked this slot. Pick another one." };
  if (slot.state === "mine") return { error: "You already booked this slot." };
  if (slot.state === "limit") {
    return {
      error: `You can book ${tutor.max_per_week} meeting${tutor.max_per_week === 1 ? "" : "s"} per week with ${tutor.name}. Pick a slot in another week.`,
    };
  }

  try {
    await sql`
      INSERT INTO meetings (tutor_id, student_id, start_at, end_at, idea_title, problem, reason, searched_where)
      VALUES (${tutorId}, ${studentId}, ${slot.start_at}, ${slot.end_at}, ${idea.title},
              ${problem}, ${reason}, ${searched})
    `;
  } catch (e) {
    const clash = meetingOverlapError(e);
    if (clash === "student") return { error: "You already have another meeting at this time." };
    if (clash === "tutor") return { error: "Someone just booked this slot. Pick another one." };
    throw e;
  }

  const student = (await sql`SELECT name, email FROM students WHERE id = ${studentId}`) as {
    name: string;
    email: string | null;
  }[];
  const studentName = student[0]?.name ?? "Student";
  const meet = tutor.meet_link ? normalizeUrl(tutor.meet_link) : null;
  const when = whenLabel(slot.start_at, tutor.slot_minutes);
  const sections = meetingSections({ idea_title: idea.title, problem, reason, searched_where: searched });
  const calendar = (who: string) =>
    googleCalendarUrl({
      title: `Meeting ${who} — ${idea.title}`,
      start: slot.start_at,
      end: slot.end_at,
      details: `${problem}\n\nJoin: ${meet ?? "link will be shared by your tutor"}`,
      location: meet,
    });

  const studentMsg: EmailMessage = {
    subject: `Meeting booked: ${idea.title} — ${fmtClassTime(slot.start_at)}`,
    heading: `Your meeting with ${tutor.name} is booked`,
    lines: [
      `When: ${when}`,
      meet
        ? "Join with the Google Meet link below at your time. Wait in the lobby - your tutor will let you in."
        : "Your tutor will share the meeting link with you before the meeting.",
      `Add it to your calendar: ${calendar(`with ${tutor.name}`)}`,
      `Can't make it? Cancel from the Book Meeting tab in the portal at least ${tutor.cancel_notice_hours} hours before, so someone else can use the slot.`,
    ],
    sections: [...sections, { title: "Tutor", lines: [tutor.name, tutor.title ?? ""], tone: "success" }],
    link: meet ? { label: "Join Google Meet", url: meet } : undefined,
  };
  queueStudentEmail(studentId, studentMsg);

  const admin = adminUrl();
  queueEmailTo(tutor.name, tutor.email, {
    subject: `New meeting: ${studentName} — ${idea.title} — ${fmtClassTime(slot.start_at)}`,
    heading: `${studentName} booked a meeting with you`,
    lines: [
      `When: ${when}`,
      `Student: ${studentName}${student[0]?.email ? ` (${student[0].email})` : ""}`,
      "Admit only this student from the Meet lobby at this time.",
      `Add it to your calendar: ${calendar(`with ${studentName}`)}`,
      admin ? `Manage it in Admin -> Meetings: ${admin}` : null,
    ],
    sections,
    link: meet ? { label: "Open your Google Meet", url: meet } : undefined,
  });

  notifyAdmin({
    title: "New meeting booked",
    body: `${studentName} with ${tutor.name}, ${fmtClassTime(slot.start_at)}`,
    url: "/admin",
  }).catch(() => {});

  revalidatePath("/portal");
  revalidatePath("/admin");
  return {};
}

async function sendCancelEmails(m: MeetingRow, tutor: TutorRow | null, by: "student" | "tutor", note?: string) {
  const when = fmtClassTime(m.start_at);
  const lines = [
    `The meeting on ${when} (${m.idea_title}) was cancelled by ${by === "student" ? m.student_name : m.tutor_name}.`,
    note ? `Note: ${note}` : null,
  ];
  queueStudentEmail(m.student_id, {
    subject: `Meeting cancelled — ${when}`,
    heading: "Your meeting was cancelled",
    lines: [...lines, "You can book another slot from the Book Meeting tab in the portal."],
  });
  if (tutor) {
    queueEmailTo(tutor.name, tutor.email, {
      subject: `Meeting cancelled: ${m.student_name} — ${when}`,
      heading: "A meeting was cancelled",
      lines: [...lines, "The slot is free again for other students."],
    });
  }
}

export async function cancelMyMeeting(id: number): Promise<Result> {
  const studentId = await requireStudentId();
  const [m] = await loadMeetings({ studentId }).then((all) => all.filter((x) => x.id === id));
  if (!m || m.status !== "booked") return { error: "This meeting cannot be cancelled." };
  const tutor = await loadTutor(m.tutor_id);
  const cancelBy = new Date(m.start_at).getTime() - (tutor?.cancel_notice_hours ?? 0) * 3_600_000;
  if (Date.now() >= cancelBy) {
    return {
      error: `It is too late to cancel here (less than ${tutor?.cancel_notice_hours ?? 0} hours left). Message your tutor instead.`,
    };
  }
  await sql`
    UPDATE meetings SET status = 'cancelled', cancelled_by = 'student', cancelled_at = now()
    WHERE id = ${id} AND student_id = ${studentId} AND status = 'booked'
  `;
  await sendCancelEmails(m, tutor, "student");
  notifyAdmin({ title: "Meeting cancelled", body: `${m.student_name} cancelled ${fmtClassTime(m.start_at)}`, url: "/admin" }).catch(
    () => {}
  );
  revalidatePath("/portal");
  revalidatePath("/admin");
  return {};
}

// ===========================================================================
// ADMIN
// ===========================================================================

export async function getMeetingsBoard(): Promise<MeetingsBoard> {
  await assertAdmin();
  const [tutors, availability, timeOff, meetings] = await Promise.all([
    loadTutors(false),
    loadAvailability(),
    loadTimeOff(),
    // Everything still to come, plus the last 60 days.
    loadMeetings({ endAfter: new Date(Date.now() - 60 * 86_400_000), limit: 500 }),
  ]);
  return { tutors, availability, timeOff, meetings };
}

export async function saveTutor(id: number | null, formData: FormData): Promise<Result> {
  await assertAdmin();
  const name = text(formData, "name", 120);
  if (!name) return { error: "Name is required." };
  const email = text(formData, "email", 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email does not look right." };
  const meet = normalizeUrl(text(formData, "meet_link", 500)) || null;
  const calendly = normalizeUrl(text(formData, "calendly_url", 500)) || null;

  const v = {
    title: text(formData, "title", 200) || null,
    bio: text(formData, "bio", 1000) || null,
    strengths: text(formData, "strengths", 1000) || null,
    slot: int(formData, "slot_minutes", 30, 10, 240),
    buffer: int(formData, "buffer_minutes", 10, 0, 120),
    ahead: int(formData, "book_ahead_days", 14, 1, 90),
    notice: int(formData, "min_notice_hours", 12, 0, 168),
    perWeek: int(formData, "max_per_week", 1, 1, 14),
    cancel: int(formData, "cancel_notice_hours", 6, 0, 168),
    active: formData.get("is_active") === "on",
    sort: int(formData, "sort_order", 0, 0, 999),
  };

  try {
    if (id) {
      await sql`
        UPDATE tutors SET
          name = ${name}, title = ${v.title}, email = ${email || null}, bio = ${v.bio},
          strengths = ${v.strengths}, meet_link = ${meet}, calendly_url = ${calendly},
          slot_minutes = ${v.slot}, buffer_minutes = ${v.buffer}, book_ahead_days = ${v.ahead},
          min_notice_hours = ${v.notice}, max_per_week = ${v.perWeek},
          cancel_notice_hours = ${v.cancel}, is_active = ${v.active}, sort_order = ${v.sort}
        WHERE id = ${id}
      `;
    } else {
      await sql`
        INSERT INTO tutors (name, title, email, bio, strengths, meet_link, calendly_url,
          slot_minutes, buffer_minutes, book_ahead_days, min_notice_hours, max_per_week,
          cancel_notice_hours, is_active, sort_order)
        VALUES (${name}, ${v.title}, ${email || null}, ${v.bio}, ${v.strengths}, ${meet}, ${calendly},
          ${v.slot}, ${v.buffer}, ${v.ahead}, ${v.notice}, ${v.perWeek}, ${v.cancel}, ${v.active}, ${v.sort})
      `;
    }
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return { error: "A tutor with this name already exists." };
    throw e;
  }
  revalidatePath("/admin");
  revalidatePath("/portal");
  return {};
}

export async function deleteTutor(id: number): Promise<Result> {
  await assertAdmin();
  const upcoming = (await sql`
    SELECT count(*)::int AS n FROM meetings WHERE tutor_id = ${id} AND status = 'booked' AND end_at > now()
  `) as { n: number }[];
  if ((upcoming[0]?.n ?? 0) > 0) {
    return { error: "This tutor has upcoming meetings. Cancel them first, or just turn the tutor off (Active)." };
  }
  await sql`DELETE FROM tutors WHERE id = ${id}`;
  revalidatePath("/admin");
  revalidatePath("/portal");
  return {};
}

export async function addAvailability(tutorId: number, formData: FormData): Promise<Result> {
  await assertAdmin();
  const weekday = Number(formData.get("weekday"));
  const start = String(formData.get("start_time") ?? "");
  const end = String(formData.get("end_time") ?? "");
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return { error: "Pick a day." };
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return { error: "Pick a start and end time." };
  if (end <= start) return { error: "End time must be after the start time." };
  const clash = (await sql`
    SELECT 1 FROM tutor_availability
    WHERE tutor_id = ${tutorId} AND weekday = ${weekday}
      AND start_time < ${end}::time AND end_time > ${start}::time
    LIMIT 1
  `) as unknown[];
  if (clash.length) return { error: "This overlaps hours you already added for that day." };
  await sql`
    INSERT INTO tutor_availability (tutor_id, weekday, start_time, end_time)
    VALUES (${tutorId}, ${weekday}, ${start}::time, ${end}::time)
  `;
  revalidatePath("/admin");
  revalidatePath("/portal");
  return {};
}

export async function deleteAvailability(id: number): Promise<Result> {
  await assertAdmin();
  await sql`DELETE FROM tutor_availability WHERE id = ${id}`;
  revalidatePath("/admin");
  revalidatePath("/portal");
  return {};
}

export async function addTimeOff(tutorId: number, formData: FormData): Promise<Result> {
  await assertAdmin();
  const date = String(formData.get("off_date") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Pick a date." };
  const note = text(formData, "note", 200) || null;
  await sql`
    INSERT INTO tutor_time_off (tutor_id, off_date, note) VALUES (${tutorId}, ${date}, ${note})
    ON CONFLICT (tutor_id, off_date) DO UPDATE SET note = EXCLUDED.note
  `;
  revalidatePath("/admin");
  revalidatePath("/portal");
  return {};
}

export async function deleteTimeOff(id: number): Promise<Result> {
  await assertAdmin();
  await sql`DELETE FROM tutor_time_off WHERE id = ${id}`;
  revalidatePath("/admin");
  revalidatePath("/portal");
  return {};
}

export async function updateMeeting(
  id: number,
  action: "completed" | "no_show" | "cancel" | "notes",
  notes: string
): Promise<Result> {
  await assertAdmin();
  const [m] = (await loadMeetings({ limit: 5000 })).filter((x) => x.id === id);
  if (!m) return { error: "Meeting not found." };
  const note = notes.trim().slice(0, 3000) || null;

  if (action === "notes") {
    await sql`UPDATE meetings SET tutor_notes = ${note} WHERE id = ${id}`;
  } else if (action === "cancel") {
    if (m.status !== "booked") return { error: "Only a booked meeting can be cancelled." };
    await sql`
      UPDATE meetings SET status = 'cancelled', cancelled_by = 'tutor', cancelled_at = now(),
        tutor_notes = COALESCE(${note}, tutor_notes)
      WHERE id = ${id}
    `;
    await sendCancelEmails(m, await loadTutor(m.tutor_id), "tutor", note ?? undefined);
    notifyStudent(m.student_id, {
      title: "Meeting cancelled",
      body: `Your meeting on ${fmtClassTime(m.start_at)} was cancelled by ${m.tutor_name}.`,
      url: "/portal",
    }).catch(() => {});
  } else {
    if (m.status === "cancelled") return { error: "This meeting was cancelled." };
    await sql`
      UPDATE meetings SET status = ${action}, tutor_notes = COALESCE(${note}, tutor_notes)
      WHERE id = ${id}
    `;
  }
  revalidatePath("/admin");
  revalidatePath("/portal");
  return {};
}
