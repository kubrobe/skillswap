-- 17_performance.sql : indexes for the queries the pages run on every load. Indexes only, no data changes.
-- Idempotent (IF NOT EXISTS): safe to run on every server start, like 05..15.
--
-- Locking: a plain CREATE INDEX blocks INSERT/UPDATE/DELETE on that one table (reads keep working) until it is built.
-- At SkillSwap's size each build takes well under a second (measured: 30-250 ms each on 200k-500k rows locally).
-- When the index already exists, IF NOT EXISTS returns at once and takes no lock.
-- CONCURRENTLY cannot be used here: src/migrations.js sends the whole file as one multi-statement query,
-- which runs as one implicit transaction, and CREATE INDEX CONCURRENTLY refuses to run inside a transaction.

-- 1. Status history of a swap, looked up by swap id.
--    GET /api/exchanges (timeline of every swap), GET /api/mobile/impact (weekly chart: max(changed_at) per completed swap),
--    and ON DELETE CASCADE from exchanges. Without it every lookup reads the whole table.
CREATE INDEX IF NOT EXISTS idx_status_log_exchange ON exchange_status_log (exchange_id);

-- 2. Ledger rows of a booking ("taught" credit of a lesson).
--    GET /api/mobile/achievements (this week's leaderboard), GET /api/mobile/impact, the /sync activity feed,
--    and ON DELETE SET NULL from slot_bookings.
CREATE INDEX IF NOT EXISTS idx_credit_booking ON credit_ledger (booking_id);

-- 3. Searches of the last 7 days (GET /api/stats/demand). INCLUDE lets both demand queries read only the index.
CREATE INDEX IF NOT EXISTS idx_search_log_time ON search_log (searched_at) INCLUDE (skill_id);

-- 4. Newest events for the live activity feed in GET /api/mobile/sync (newest 12 of each kind).
CREATE INDEX IF NOT EXISTS idx_bookings_created     ON slot_bookings (created_at);
CREATE INDEX IF NOT EXISTS idx_slot_reviews_created ON slot_reviews (created_at);
CREATE INDEX IF NOT EXISTS idx_credit_taught_created ON credit_ledger (created_at) WHERE reason = 'taught';

-- 5. Bookings of a time slot: the foreign key slot_bookings.slot_id -> offer_slots(id) ON DELETE CASCADE has only the
--    partial unique index (status = 'BOOKED'), so deleting an offer (and its slots) scans all bookings once per slot.
CREATE INDEX IF NOT EXISTS idx_bookings_slot ON slot_bookings (slot_id);

-- Redundant index (not dropped here): idx_slots_offer (07_mobile.sql) is an exact copy of the UNIQUE constraint's
-- index offer_slots_offer_id_weekday_hour_key. 07_mobile.sql re-creates it on every start, so first delete that
-- CREATE INDEX line from 07_mobile.sql, then add here:
--   DROP INDEX IF EXISTS idx_slots_offer;
