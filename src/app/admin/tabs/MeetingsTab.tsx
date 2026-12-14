"use client";

import { useState } from "react";
import {
  addAvailability,
  addTimeOff,
  deleteAvailability,
  deleteTimeOff,
  deleteTutor,
  saveTutor,
  updateMeeting,
} from "@/actions/meetings";
import type { MeetingRow, MeetingsBoard, TutorRow } from "@/lib/meetings";
import { WEEKDAYS } from "@/lib/constants";
import { Card, Modal, Msg, btn, fieldClass, fmt, fmtDay, useAction } from "../ui";

const STATUS_CHIP: Record<MeetingRow["status"], string> = {
  booked: "bg-emerald-100 text-emerald-700",
  completed: "bg-brand-50 text-brand-700",
  cancelled: "bg-slate-100 text-slate-500",
  no_show: "bg-rose-100 text-rose-700",
};

function timeOnly(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: "Asia/Karachi", hour: "numeric", minute: "2-digit" });
}

function pkToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
}

function pkDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
}

export default function MeetingsTab({ board }: { board: MeetingsBoard }) {
  const [view, setView] = useState<"bookings" | "tutors">("bookings");
  return (
    <>
      <div className="flex gap-2 mb-4">
        {(
          [
            ["bookings", "Bookings"],
            ["tutors", "Tutors & availability"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setView(k)}
            className={`rounded-xl px-4 py-2 text-sm font-semibold ${
              view === k ? "bg-brand-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {view === "bookings" ? <Bookings board={board} /> : <Tutors board={board} />}
    </>
  );
}

// ===========================================================================
// Bookings
// ===========================================================================

function Bookings({ board }: { board: MeetingsBoard }) {
  const [tutorFilter, setTutorFilter] = useState<number | 0>(0);
  // Read once on mount; fine for a list the tutor reloads anyway.
  const [now] = useState(() => Date.now());
  const today = pkToday();

  const rows = board.meetings.filter((m) => !tutorFilter || m.tutor_id === tutorFilter);
  const upcoming = rows
    .filter((m) => m.status === "booked" && new Date(m.end_at).getTime() > now)
    .sort((a, b) => a.start_at.localeCompare(b.start_at));
  const todays = upcoming.filter((m) => pkDay(m.start_at) === today);
  const later = upcoming.filter((m) => pkDay(m.start_at) !== today);
  const past = rows.filter((m) => !upcoming.includes(m));

  return (
    <>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">Meeting bookings</h2>
          <select
            value={tutorFilter}
            onChange={(e) => setTutorFilter(Number(e.target.value))}
            className="rounded-xl border border-slate-300 px-2 py-1.5 text-sm bg-white"
          >
            <option value={0}>All tutors</option>
            {board.tutors.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-slate-500 mt-1">
          Everyone uses the tutor&apos;s one Meet link. Keep <b>Quick access OFF</b> in Meet host controls and admit
          only the student booked for that time.
        </p>
      </Card>

      <Section title={`Today (${todays.length})`} empty="No meetings today." rows={todays} highlight />
      <Section title={`Upcoming (${later.length})`} empty="Nothing booked yet." rows={later} />
      <Section title={`Past & cancelled (${past.length})`} empty="No past meetings." rows={past} collapsed />
    </>
  );
}

function Section({
  title,
  empty,
  rows,
  highlight = false,
  collapsed = false,
}: {
  title: string;
  empty: string;
  rows: MeetingRow[];
  highlight?: boolean;
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(!collapsed);
  return (
    <Card className={highlight && rows.length ? "ring-emerald-200" : ""}>
      <button onClick={() => setOpen(!open)} className="w-full flex items-center justify-between font-bold">
        {title}
        <span className="text-slate-400 text-sm">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          {rows.length === 0 && <p className="text-sm text-slate-500">{empty}</p>}
          {rows.map((m) => (
            <MeetingItem key={m.id} m={m} />
          ))}
        </div>
      )}
    </Card>
  );
}

function MeetingItem({ m }: { m: MeetingRow }) {
  const [expanded, setExpanded] = useState(false);
  const [notes, setNotes] = useState(m.tutor_notes ?? "");
  const { pending, error, ok, run } = useAction();

  const act = (action: "completed" | "no_show" | "cancel" | "notes", success: string) =>
    run(() => updateMeeting(m.id, action, notes), { success });

  return (
    <div className="rounded-xl ring-1 ring-slate-200 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">
            {fmt(m.start_at)} – {timeOnly(m.end_at)}
          </p>
          <p className="text-sm text-slate-600">
            <b>{m.student_name}</b>
            {m.student_email && <span className="text-slate-500"> · {m.student_email}</span>}
            <span className="text-slate-400"> → {m.tutor_name}</span>
          </p>
          <p className="text-sm text-brand-700 font-medium truncate">{m.idea_title}</p>
        </div>
        <span className={`text-xs rounded-full px-2 py-0.5 font-medium ${STATUS_CHIP[m.status]}`}>
          {m.status.replace("_", "-")}
          {m.status === "cancelled" && m.cancelled_by ? ` by ${m.cancelled_by}` : ""}
        </span>
      </div>

      <button onClick={() => setExpanded(!expanded)} className="text-xs text-brand-700 underline mt-1">
        {expanded ? "Hide details" : "Show problem & details"}
      </button>

      {expanded && (
        <div className="mt-2 space-y-2 text-sm">
          <Detail label="Problem" value={m.problem} />
          <Detail label="Why help is needed" value={m.reason} />
          <Detail label="Already searched" value={m.searched_where || "—"} />
          <p className="text-xs text-slate-400">Booked {fmt(m.created_at)}</p>

          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Notes for the student (shown in their portal)"
            className={fieldClass()}
          />
          <div className="flex flex-wrap gap-2">
            <button disabled={pending} onClick={() => act("notes", "Notes saved.")} className={btn.small}>
              Save notes
            </button>
            {m.status !== "cancelled" && (
              <>
                <button disabled={pending} onClick={() => act("completed", "Marked completed.")} className={btn.small}>
                  ✓ Completed
                </button>
                <button disabled={pending} onClick={() => act("no_show", "Marked no-show.")} className={btn.small}>
                  No-show
                </button>
              </>
            )}
            {m.status === "booked" && (
              <button
                disabled={pending}
                onClick={() => {
                  if (window.confirm("Cancel this meeting? The student is emailed and the slot is freed.")) {
                    act("cancel", "Cancelled - student emailed.");
                  }
                }}
                className={btn.smallDanger}
              >
                Cancel meeting
              </button>
            )}
          </div>
          <Msg error={error} ok={ok} />
        </div>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className="whitespace-pre-wrap text-slate-700">{value}</p>
    </div>
  );
}

// ===========================================================================
// Tutors, availability, time off
// ===========================================================================

function Tutors({ board }: { board: MeetingsBoard }) {
  const [editing, setEditing] = useState<TutorRow | null>(null);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <Card>
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-bold">Tutors</h2>
            <p className="text-xs text-slate-500">
              Add your email (booking emails go there), your Meet link, your strengths and your free hours.
            </p>
          </div>
          <button onClick={() => setAdding(true)} className={btn.primary}>
            + Add tutor
          </button>
        </div>
      </Card>

      {board.tutors.map((t) => (
        <TutorCard
          key={t.id}
          t={t}
          board={board}
          onEdit={() => setEditing(t)}
        />
      ))}

      {(adding || editing) && (
        <Modal
          title={editing ? `Edit ${editing.name}` : "Add tutor"}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          wide
        >
          <TutorForm
            tutor={editing}
            onDone={() => {
              setAdding(false);
              setEditing(null);
            }}
          />
        </Modal>
      )}
    </>
  );
}

function TutorCard({ t, board, onEdit }: { t: TutorRow; board: MeetingsBoard; onEdit: () => void }) {
  const hours = board.availability.filter((a) => a.tutor_id === t.id);
  const off = board.timeOff.filter((o) => o.tutor_id === t.id);
  const { pending, error, run } = useAction();
  const missing = [!t.email && "email", !t.meet_link && "Meet link", hours.length === 0 && "free hours"].filter(
    Boolean
  ) as string[];

  return (
    <Card className={t.is_active ? "" : "opacity-60"}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-bold">
            {t.name} {!t.is_active && <span className="text-xs font-normal text-slate-500">(off)</span>}
          </h3>
          {t.title && <p className="text-sm text-slate-500">{t.title}</p>}
          <p className="text-xs text-slate-500 mt-1">
            {t.email ?? "no email"} · {t.slot_minutes} min slots · {t.buffer_minutes} min gap · max {t.max_per_week}/
            student/week · book {t.min_notice_hours}h–{t.book_ahead_days}d ahead
          </p>
          {t.strengths && <p className="text-xs text-slate-600 mt-1">💪 {t.strengths}</p>}
          <p className="text-xs mt-1">
            {t.meet_link ? (
              <a href={t.meet_link} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">
                Meet link
              </a>
            ) : (
              <span className="text-slate-400">No Meet link</span>
            )}
            {t.calendly_url && (
              <>
                {" · "}
                <a href={t.calendly_url} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">
                  Calendly
                </a>
              </>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={onEdit} className={btn.small}>
            Edit
          </button>
          <button
            disabled={pending}
            onClick={() => {
              if (window.confirm(`Delete ${t.name}? Their hours and past meetings are deleted too.`)) {
                run(() => deleteTutor(t.id));
              }
            }}
            className={btn.smallDanger}
          >
            Delete
          </button>
        </div>
      </div>
      {missing.length > 0 && (
        <p className="mt-2 rounded-lg bg-amber-50 text-amber-800 text-xs px-2 py-1">Missing: {missing.join(", ")}</p>
      )}
      <Msg error={error} />

      <div className="mt-4 border-t pt-3">
        <p className="text-sm font-semibold mb-2">Weekly free hours (Pakistan time)</p>
        {hours.length === 0 && <p className="text-xs text-slate-500 mb-2">None yet - students can&apos;t book.</p>}
        <ul className="space-y-1 mb-2">
          {hours.map((h) => (
            <li key={h.id} className="flex items-center justify-between text-sm rounded-lg bg-slate-50 px-3 py-1.5">
              <span>
                <b>{WEEKDAYS[h.weekday]}</b> {h.start_time} – {h.end_time}
              </span>
              <button
                disabled={pending}
                onClick={() => run(() => deleteAvailability(h.id))}
                className="text-xs text-rose-600 underline"
              >
                remove
              </button>
            </li>
          ))}
        </ul>
        <AddHours tutorId={t.id} />
      </div>

      <div className="mt-4 border-t pt-3">
        <p className="text-sm font-semibold mb-2">Days off</p>
        <ul className="space-y-1 mb-2">
          {off.map((o) => (
            <li key={o.id} className="flex items-center justify-between text-sm rounded-lg bg-slate-50 px-3 py-1.5">
              <span>
                {fmtDay(o.off_date)} {o.note && <span className="text-slate-500">· {o.note}</span>}
              </span>
              <button
                disabled={pending}
                onClick={() => run(() => deleteTimeOff(o.id))}
                className="text-xs text-rose-600 underline"
              >
                remove
              </button>
            </li>
          ))}
        </ul>
        <AddTimeOff tutorId={t.id} />
      </div>
    </Card>
  );
}

function AddHours({ tutorId }: { tutorId: number }) {
  const { pending, error, run } = useAction();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        run(() => addAvailability(tutorId, fd));
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <select name="weekday" defaultValue={0} className="rounded-xl border border-slate-300 px-2 py-2 text-sm bg-white">
        {WEEKDAYS.map((d, i) => (
          <option key={d} value={i}>
            {d}
          </option>
        ))}
      </select>
      <input type="time" name="start_time" defaultValue="18:00" required className="rounded-xl border border-slate-300 px-2 py-1.5 text-sm" />
      <span className="text-sm text-slate-500 pb-2">to</span>
      <input type="time" name="end_time" defaultValue="20:00" required className="rounded-xl border border-slate-300 px-2 py-1.5 text-sm" />
      <button disabled={pending} className={btn.small}>
        + Add hours
      </button>
      <div className="w-full">
        <Msg error={error} />
      </div>
    </form>
  );
}

function AddTimeOff({ tutorId }: { tutorId: number }) {
  const { pending, error, run } = useAction();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        run(() => addTimeOff(tutorId, fd));
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <input type="date" name="off_date" required className="rounded-xl border border-slate-300 px-2 py-1.5 text-sm" />
      <input name="note" placeholder="Note (optional)" className="rounded-xl border border-slate-300 px-2 py-1.5 text-sm" />
      <button disabled={pending} className={btn.small}>
        + Add day off
      </button>
      <div className="w-full">
        <Msg error={error} />
      </div>
    </form>
  );
}

function TutorForm({ tutor, onDone }: { tutor: TutorRow | null; onDone: () => void }) {
  const { pending, error, run } = useAction();
  const t = tutor;

  const num = (name: keyof TutorRow, label: string, def: number, hint?: string) => (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <input type="number" name={name} defaultValue={(t?.[name] as number) ?? def} min={0} className={fieldClass()} />
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        run(() => saveTutor(t?.id ?? null, fd), { onDone });
      }}
      className="space-y-3"
    >
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block">
          <span className="text-sm font-medium">Name *</span>
          <input name="name" required defaultValue={t?.name ?? ""} className={fieldClass()} />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Email (booking emails come here)</span>
          <input type="email" name="email" defaultValue={t?.email ?? ""} className={fieldClass()} />
        </label>
      </div>
      <label className="block">
        <span className="text-sm font-medium">Title</span>
        <input name="title" defaultValue={t?.title ?? ""} placeholder="AI Engineer at Xeven Solutions" className={fieldClass()} />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Strengths / domains</span>
        <input
          name="strengths"
          defaultValue={t?.strengths ?? ""}
          placeholder="RAG, LangChain, n8n automations, Python, Deployment"
          className={fieldClass()}
        />
        <span className="text-xs text-slate-500">Comma-separated. Students see these as tags to pick the right tutor.</span>
      </label>
      <label className="block">
        <span className="text-sm font-medium">Short bio</span>
        <textarea name="bio" rows={2} defaultValue={t?.bio ?? ""} className={fieldClass()} />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Google Meet link (one link for every slot)</span>
        <input name="meet_link" defaultValue={t?.meet_link ?? ""} placeholder="https://meet.google.com/abc-defg-hij" className={fieldClass()} />
        <span className="text-xs text-slate-500">
          Sent in the confirmation email and shown on the student&apos;s booking. Keep Quick access OFF in Meet so
          students wait in the lobby.
        </span>
      </label>
      <label className="block">
        <span className="text-sm font-medium">Calendly link (optional)</span>
        <input name="calendly_url" defaultValue={t?.calendly_url ?? ""} placeholder="https://calendly.com/your-name/30min" className={fieldClass()} />
        <span className="text-xs text-slate-500">
          Shown as &quot;Prefer Calendly?&quot; under your slots. Calendly bookings do not lock portal slots - connect
          Calendly to your Google Calendar or use different hours there.
        </span>
      </label>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {num("slot_minutes", "Slot length (min)", 30)}
        {num("buffer_minutes", "Gap between slots (min)", 10)}
        {num("max_per_week", "Max per student / week", 1, "Meetings one student can book with you each Mon–Sun.")}
        {num("min_notice_hours", "Min notice (hours)", 12)}
        {num("book_ahead_days", "Book ahead (days)", 14)}
        {num("cancel_notice_hours", "Student cancel until (hours before)", 6)}
        {num("sort_order", "Order", 0)}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_active" defaultChecked={t?.is_active ?? true} />
        Active (students can see and book)
      </label>
      <div className="flex gap-2">
        <button disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onDone} className="text-sm text-slate-500 underline">
          Cancel
        </button>
      </div>
      <Msg error={error} />
    </form>
  );
}
