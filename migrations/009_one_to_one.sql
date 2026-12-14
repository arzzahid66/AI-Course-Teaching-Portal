-- ---------------------------------------------------------------------------
-- 009 — 1:1 meetings between a student and a tutor
--
-- A student writes their project idea in the portal, then books a short 1:1
-- with one of the tutors to get unstuck: the problem, why they need help,
-- where they already searched, and one free slot from that tutor's weekly
-- availability. A booked slot is locked for everyone else.
--
--   * tutors              — profile shown to students + booking rules
--   * tutor_availability  — weekly hours (Pakistan time), several per day
--   * tutor_time_off      — whole days a tutor is away
--   * student_ideas       — one project idea per student
--   * meetings            — the bookings
--
-- Additive and idempotent. Safe to run against a live database, and twice.
--
--   node --env-file=.env scripts/apply-migration.mjs migrations/009_one_to_one.sql
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS tutors (
  id                  serial PRIMARY KEY,
  name                text NOT NULL,
  title               text,                         -- "AI Engineer at Xeven Solutions"
  email               text,                         -- booking emails go here
  bio                 text,
  strengths           text,                         -- comma-separated domains
  meet_link           text,                         -- one permanent Google Meet link
  calendly_url        text,                         -- optional
  slot_minutes        int  NOT NULL DEFAULT 30,
  buffer_minutes      int  NOT NULL DEFAULT 10,     -- gap between two slots
  book_ahead_days     int  NOT NULL DEFAULT 14,
  min_notice_hours    int  NOT NULL DEFAULT 12,     -- earliest a slot can be booked
  max_per_week        int  NOT NULL DEFAULT 1,      -- meetings one student may book per week (Mon-Sun)
  cancel_notice_hours int  NOT NULL DEFAULT 6,      -- student may cancel until this close
  is_active           boolean NOT NULL DEFAULT true,
  sort_order          int  NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tutors_name ON tutors(lower(name));

CREATE TABLE IF NOT EXISTS tutor_availability (
  id         serial PRIMARY KEY,
  tutor_id   int  NOT NULL REFERENCES tutors(id) ON DELETE CASCADE,
  weekday    int  NOT NULL CHECK (weekday BETWEEN 0 AND 6),   -- 0 = Sunday
  start_time time NOT NULL,
  end_time   time NOT NULL,
  CONSTRAINT tutor_availability_window CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_tutor_availability ON tutor_availability(tutor_id, weekday);

CREATE TABLE IF NOT EXISTS tutor_time_off (
  id        serial PRIMARY KEY,
  tutor_id  int  NOT NULL REFERENCES tutors(id) ON DELETE CASCADE,
  off_date  date NOT NULL,
  note      text,
  UNIQUE (tutor_id, off_date)
);

CREATE TABLE IF NOT EXISTS student_ideas (
  student_id  int PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  title       text NOT NULL,
  description text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS meetings (
  id               serial PRIMARY KEY,
  tutor_id         int  NOT NULL REFERENCES tutors(id) ON DELETE CASCADE,
  student_id       int  NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  start_at         timestamptz NOT NULL,
  end_at           timestamptz NOT NULL,
  idea_title       text NOT NULL,                  -- snapshot at booking time
  problem          text NOT NULL,
  reason           text NOT NULL,
  searched_where   text,
  status           text NOT NULL DEFAULT 'booked'
                   CHECK (status IN ('booked', 'cancelled', 'completed', 'no_show')),
  tutor_notes      text,
  cancelled_by     text,                           -- 'student' | 'tutor'
  created_at       timestamptz NOT NULL DEFAULT now(),
  cancelled_at     timestamptz,
  reminder_sent_at timestamptz,
  CONSTRAINT meeting_window CHECK (end_at > start_at)
);

-- The slot lock, enforced by Postgres: two BOOKED meetings of the same tutor
-- can never overlap, however many students click "Book" at the same moment.
DO $$ BEGIN
  ALTER TABLE meetings ADD CONSTRAINT meeting_tutor_no_overlap
    EXCLUDE USING gist (tutor_id WITH =, tstzrange(start_at, end_at) WITH &&)
    WHERE (status = 'booked');
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL; END $$;

-- And a student cannot sit in two meetings at once (with two different tutors).
DO $$ BEGIN
  ALTER TABLE meetings ADD CONSTRAINT meeting_student_no_overlap
    EXCLUDE USING gist (student_id WITH =, tstzrange(start_at, end_at) WITH &&)
    WHERE (status = 'booked');
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_meetings_tutor   ON meetings(tutor_id, start_at);
CREATE INDEX IF NOT EXISTS idx_meetings_student ON meetings(student_id, start_at DESC);
CREATE INDEX IF NOT EXISTS idx_meetings_status  ON meetings(status, start_at);

-- The three tutors. Email, Meet link and hours are filled in Admin -> Meetings.
INSERT INTO tutors (name, title, bio, sort_order)
VALUES
  ('Abdul Rehman Zahid', 'AI Engineer at Xeven Solutions',
   '3 years of experience building real-world AI applications.', 0),
  ('Muhammad Faizan Mumtaz', 'AI Engineer at Xeven Solutions',
   '2 years of experience building production AI systems and automations.', 1),
  ('Bushra Akram', 'AI Educator & Technical Content Creator',
   'Teaches AI, Prompt Engineering, Python and n8n, with a special focus on AI for Kids.', 2)
ON CONFLICT DO NOTHING;
