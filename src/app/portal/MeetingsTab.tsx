"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { bookMeeting, cancelMyMeeting, saveMyIdea } from "@/actions/meetings";
import type { Slot, StudentMeetingView, StudentMeetingsData, StudentTutorView } from "@/lib/meetings";
import { MEETING_JOIN_EARLY_MIN, SEARCH_SOURCES } from "@/lib/constants";
import { Card, fmtWhen } from "./sections";

const field =
  "w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-100 outline-none";

const STATUS_CHIP: Record<string, string> = {
  booked: "bg-emerald-100 text-emerald-700",
  completed: "bg-brand-50 text-brand-700",
  cancelled: "bg-slate-100 text-slate-500",
  no_show: "bg-rose-100 text-rose-700",
};

function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    timeZone: "Asia/Karachi",
    weekday: "long",
    day: "numeric",
    month: "short",
  });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    timeZone: "Asia/Karachi",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Run a server action, show its error, refresh the page data on success. */
function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run(fn: () => Promise<{ error?: string }>, onOk?: () => void) {
    setError(null);
    start(async () => {
      try {
        const res = await fn();
        if (res?.error) return setError(res.error);
        onOk?.();
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong.");
      }
    });
  }
  return { pending, error, run };
}

export default function MeetingsTab({ data }: { data: StudentMeetingsData }) {
  const [justBooked, setJustBooked] = useState(false);
  return (
    <>
      <Card className="bg-brand-50/40 ring-brand-100">
        <h2 className="font-bold">Book a meeting with a tutor</h2>
        <p className="text-sm text-slate-600 mt-1">
          Stuck on your project? Write your idea, tell your tutor what is confusing you and where you
          already looked, then pick a free slot. You both get a confirmation email with the Google
          Meet link.
        </p>
      </Card>

      {justBooked && (
        <Card className="ring-emerald-200 bg-emerald-50">
          <p className="text-sm text-emerald-800 font-semibold">
            ✅ Booked! Check your email for the confirmation and the Meet link.
          </p>
        </Card>
      )}

      {data.upcoming.map((m) => (
        <UpcomingMeeting key={m.id} m={m} />
      ))}

      <IdeaCard idea={data.idea} />

      {data.idea ? (
        <BookingForm data={data} onBooked={() => setJustBooked(true)} />
      ) : (
        <Card>
          <p className="text-sm text-slate-500">
            🔒 Write your project idea above first - then you can book a meeting.
          </p>
        </Card>
      )}

      {data.past.length > 0 && (
        <Card>
          <h2 className="font-bold mb-2">Past meetings</h2>
          <ul className="divide-y text-sm">
            {data.past.map((m) => (
              <li key={m.id} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">
                    {m.tutor_name} · {m.idea_title}
                  </span>
                  <span className={`text-xs rounded-full px-2 py-0.5 font-medium ${STATUS_CHIP[m.status]}`}>
                    {m.status.replace("_", "-")}
                  </span>
                </div>
                <p className="text-xs text-slate-500">{fmtWhen(m.start_at)}</p>
                {m.tutor_notes && (
                  <p className="text-xs mt-1 rounded-lg bg-slate-50 px-2 py-1 text-slate-600 whitespace-pre-wrap">
                    Tutor&apos;s note: {m.tutor_notes}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function UpcomingMeeting({ m }: { m: StudentMeetingView }) {
  const { pending, error, run } = useRun();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const joinFrom = new Date(m.start_at).getTime() - MEETING_JOIN_EARLY_MIN * 60_000;
  const live = now !== null && now >= joinFrom && now < new Date(m.end_at).getTime();

  return (
    <Card className={live ? "ring-emerald-300 bg-emerald-50/50" : "ring-brand-200"}>
      <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">
        {live ? "Happening now" : "Your upcoming meeting"}
      </p>
      <h3 className="font-bold mt-1">
        {fmtWhen(m.start_at)} – {timeLabel(m.end_at)}
      </h3>
      <p className="text-sm text-slate-600">
        with <b>{m.tutor_name}</b> · {m.idea_title}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {m.meet_link ? (
          <a
            href={m.meet_link}
            target="_blank"
            rel="noopener noreferrer"
            className={`rounded-xl px-4 py-2.5 text-sm font-semibold ${
              live ? "bg-emerald-600 text-white" : "bg-white text-brand-700 ring-1 ring-brand-200"
            }`}
          >
            🎥 Join Google Meet
          </a>
        ) : (
          <p className="text-xs text-slate-500">Your tutor will share the meeting link before the meeting.</p>
        )}
        {m.can_cancel && (
          <button
            disabled={pending}
            onClick={() => {
              if (window.confirm("Cancel this meeting? The slot will be freed for other students.")) {
                run(() => cancelMyMeeting(m.id));
              }
            }}
            className="rounded-xl px-4 py-2.5 text-sm text-rose-700 ring-1 ring-rose-200 disabled:opacity-50"
          >
            Cancel
          </button>
        )}
      </div>
      {m.meet_link && !live && (
        <p className="text-xs text-slate-500 mt-2">
          Join at your time and wait in the lobby - your tutor will let you in.
        </p>
      )}
      {error && <p className="text-rose-600 text-sm mt-2">{error}</p>}
    </Card>
  );
}

function IdeaCard({ idea }: { idea: StudentMeetingsData["idea"] }) {
  const [editing, setEditing] = useState(!idea);
  const { pending, error, run } = useRun();

  if (!editing && idea) {
    return (
      <Card>
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">My project idea</p>
          <button onClick={() => setEditing(true)} className="text-sm text-brand-700 underline">
            Edit
          </button>
        </div>
        <h3 className="font-bold mt-1">{idea.title}</h3>
        {idea.description && (
          <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap">{idea.description}</p>
        )}
      </Card>
    );
  }

  return (
    <Card>
      <h2 className="font-bold mb-1">My project idea</h2>
      <p className="text-xs text-slate-500 mb-3">What are you building? Your tutor sees this with every booking.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(() => saveMyIdea(fd), () => setEditing(false));
        }}
        className="space-y-2"
      >
        <input
          name="title"
          defaultValue={idea?.title ?? ""}
          placeholder="Title, e.g. WhatsApp bot that answers clinic FAQs"
          maxLength={150}
          required
          className={field}
        />
        <textarea
          name="description"
          defaultValue={idea?.description ?? ""}
          placeholder="A few lines: what it does, who it is for, tools you plan to use"
          rows={3}
          maxLength={2000}
          className={field}
        />
        <div className="flex gap-2">
          <button disabled={pending} className="rounded-xl bg-brand-600 px-4 py-2.5 text-white text-sm font-semibold disabled:opacity-50">
            {pending ? "Saving…" : "Save idea"}
          </button>
          {idea && (
            <button type="button" onClick={() => setEditing(false)} className="text-sm text-slate-500 underline">
              Cancel
            </button>
          )}
        </div>
        {error && <p className="text-rose-600 text-sm">{error}</p>}
      </form>
    </Card>
  );
}

function BookingForm({ data, onBooked }: { data: StudentMeetingsData; onBooked: () => void }) {
  const [tutorId, setTutorId] = useState<number | null>(data.tutors.length === 1 ? data.tutors[0].id : null);
  const [slot, setSlot] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const { pending, error, run } = useRun();
  const tutor = data.tutors.find((t) => t.id === tutorId) ?? null;

  if (data.tutors.length === 0) {
    return (
      <Card>
        <p className="text-sm text-slate-500">No tutors are taking meetings yet. Check back soon.</p>
      </Card>
    );
  }

  return (
    <Card>
      <h2 className="font-bold mb-3">Book a meeting</h2>
      <form
        key={formKey}
        onSubmit={(e) => {
          e.preventDefault();
          if (!tutorId || !slot) return;
          const fd = new FormData(e.currentTarget);
          fd.set("tutor_id", String(tutorId));
          fd.set("start_at", slot);
          run(
            () => bookMeeting(fd),
            () => {
              setSlot(null);
              setFormKey((k) => k + 1);
              onBooked();
            }
          );
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <p className="text-xs text-slate-500">Your name</p>
            <p className="font-medium truncate">{data.name}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Project</p>
            <p className="font-medium truncate">{data.idea?.title}</p>
          </div>
        </div>

        <label className="block">
          <span className="text-sm font-semibold">What is the actual problem?</span>
          <textarea
            name="problem"
            rows={3}
            required
            maxLength={3000}
            placeholder="e.g. My LangChain agent calls the same tool again and again and never answers."
            className={`${field} mt-1`}
          />
        </label>

        <label className="block">
          <span className="text-sm font-semibold">Why do you need help? What is confusing you?</span>
          <textarea
            name="reason"
            rows={3}
            required
            maxLength={3000}
            placeholder="e.g. I don't understand how the agent decides it is done, or what a stop condition is."
            className={`${field} mt-1`}
          />
        </label>

        <fieldset>
          <legend className="text-sm font-semibold">Where did you already search?</legend>
          <p className="text-xs text-slate-500 mb-2">Pick all that apply.</p>
          <div className="flex flex-wrap gap-2">
            {SEARCH_SOURCES.map((s) => (
              <label key={s} className="cursor-pointer">
                <input type="checkbox" name="searched" value={s} className="peer sr-only" />
                <span className="inline-block rounded-full px-3 py-1.5 text-xs ring-1 ring-slate-300 text-slate-600 peer-checked:bg-brand-600 peer-checked:text-white peer-checked:ring-brand-600 peer-focus-visible:ring-2">
                  {s}
                </span>
              </label>
            ))}
          </div>
          <input
            name="searched_other"
            maxLength={300}
            placeholder="Anything else? Links or names (optional)"
            className={`${field} mt-2`}
          />
        </fieldset>

        <fieldset>
          <legend className="text-sm font-semibold mb-2">Pick a tutor</legend>
          <div className="space-y-2">
            {data.tutors.map((t) => (
              <TutorOption
                key={t.id}
                t={t}
                selected={t.id === tutorId}
                onSelect={() => {
                  setTutorId(t.id);
                  setSlot(null);
                }}
              />
            ))}
          </div>
        </fieldset>

        {tutor && <SlotPicker tutor={tutor} value={slot} onChange={setSlot} />}

        {error && <p className="text-rose-600 text-sm">{error}</p>}

        <button
          disabled={pending || !tutorId || !slot}
          className="w-full rounded-xl bg-brand-600 px-4 py-3 text-white font-semibold disabled:opacity-50"
        >
          {pending
            ? "Booking…"
            : slot
              ? `Book ${fmtWhen(slot)}`
              : tutorId
                ? "Pick a time slot"
                : "Pick a tutor"}
        </button>
      </form>
    </Card>
  );
}

function TutorOption({ t, selected, onSelect }: { t: StudentTutorView; selected: boolean; onSelect: () => void }) {
  const free = t.slots.filter((s) => s.state === "free").length;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`w-full text-left rounded-xl p-3 ring-1 transition ${
        selected ? "ring-2 ring-brand-500 bg-brand-50/50" : "ring-slate-200"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{t.name}</span>
        <span className="text-xs text-slate-500 shrink-0">
          {free > 0 ? `${free} free slot${free === 1 ? "" : "s"}` : t.calendly_url ? "via Calendly" : "no free slots"}
        </span>
      </div>
      {t.title && <p className="text-xs text-slate-500">{t.title}</p>}
      {t.strengths.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {t.strengths.map((s) => (
            <span key={s} className="text-[11px] rounded-full bg-slate-100 text-slate-700 px-2 py-0.5">
              {s}
            </span>
          ))}
        </div>
      )}
    </button>
  );
}

function SlotPicker({
  tutor,
  value,
  onChange,
}: {
  tutor: StudentTutorView;
  value: string | null;
  onChange: (v: string) => void;
}) {
  const days = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const s of tutor.slots) {
      const k = dayLabel(s.start_at);
      map.set(k, [...(map.get(k) ?? []), s]);
    }
    return [...map.entries()];
  }, [tutor.slots]);
  const hasLimit = tutor.slots.some((s) => s.state === "limit");

  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <p className="text-sm font-semibold">
        {tutor.name}&apos;s free time <span className="font-normal text-slate-500">· {tutor.slot_minutes} min each</span>
      </p>

      {days.length === 0 && (
        <p className="text-sm text-slate-500 mt-2">
          {tutor.calendly_url ? "Book with this tutor on Calendly below." : "No open slots right now. Check back later."}
        </p>
      )}

      <div className="mt-2 space-y-3">
        {days.map(([day, slots]) => (
          <div key={day}>
            <p className="text-xs font-semibold text-slate-500 mb-1">{day}</p>
            <div className="flex flex-wrap gap-2">
              {slots.map((s) => {
                const picked = value === s.start_at;
                const style =
                  s.state === "free"
                    ? picked
                      ? "bg-brand-600 text-white ring-brand-600"
                      : "bg-white text-slate-800 ring-slate-300"
                    : s.state === "mine"
                      ? "bg-emerald-100 text-emerald-800 ring-emerald-300"
                      : "bg-slate-100 text-slate-400 ring-slate-200 line-through";
                const hint =
                  s.state === "booked"
                    ? "Already booked"
                    : s.state === "mine"
                      ? "Your booking"
                      : s.state === "limit"
                        ? "Weekly limit reached"
                        : "";
                return (
                  <button
                    key={s.start_at}
                    type="button"
                    disabled={s.state !== "free"}
                    onClick={() => onChange(s.start_at)}
                    title={hint}
                    className={`rounded-lg px-3 py-1.5 text-sm ring-1 ${style}`}
                  >
                    {timeLabel(s.start_at)}
                    {s.state === "booked" && <span className="sr-only"> (already booked)</span>}
                    {s.state === "mine" && " ✓"}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {days.length > 0 && (
        <p className="text-[11px] text-slate-400 mt-2">
          Crossed out = already booked{hasLimit ? " or past your weekly limit" : ""}. ✓ = yours.
        </p>
      )}
      {hasLimit && (
        <p className="text-xs text-amber-700 mt-1">
          You can book {tutor.max_per_week} meeting{tutor.max_per_week === 1 ? "" : "s"} per week with {tutor.name}.
        </p>
      )}

      {tutor.calendly_url && (
        <a
          href={tutor.calendly_url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-block text-sm text-brand-700 underline"
        >
          Prefer Calendly? Book with {tutor.name.split(" ")[0]} there →
        </a>
      )}
    </div>
  );
}
