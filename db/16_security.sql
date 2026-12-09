-- Security (December 2026): wrong check-in codes are counted per lesson (5 tries, then the lesson is locked),
-- so the 4-digit code cannot be guessed. Idempotent: safe to run again.
ALTER TABLE slot_bookings ADD COLUMN IF NOT EXISTS checkin_attempts SMALLINT NOT NULL DEFAULT 0;
