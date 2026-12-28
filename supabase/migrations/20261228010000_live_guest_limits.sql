-- Live Quiz guest limits: one caller can neither guess PINs without limit nor fill a room's guest seats.
-- Written for Dice to run manually in the Supabase SQL Editor. Do not run via CLI/MCP.
--
-- ROLLOUT ORDER: apply 20261228000000_live_guests.sql first (if not applied yet), then this file, THEN deploy the code.
-- The new join route calls live_guest_lookup and the 4-arg live_join_guest, so without this SQL every guest join fails.
-- Nothing on main calls live_join_guest, so applying this early breaks nothing there. Only a deployment of the
-- commit that added 20261228000000 (3-arg call) loses guest join between this SQL and the new deploy.
--
-- What it does:
--   1. NEW table live_guest_rate: counters only, keyed by an HMAC of the caller's IP (never the raw IP).
--   2. NEW live_guest_lookup(p_pin, p_ip_key): PIN lookup for guests; at most 60 failed lookups per IP per 10 minutes.
--   3. live_join_guest gets p_ip_key: at most 60 new guests per IP per room (a school shares one address), and the
--      room cap drops from 300 to 100. The 3-arg version is dropped first, otherwise PostgREST sees two candidates.
-- Contains DROP FUNCTION x1, re-created in the same transaction. No data is deleted.
-- Rows older than a day are removed by live_guest_lookup itself (no cron).

BEGIN;

-- 1. Counters. 'pin:<ip>' = failed lookups in the current window, 'seat:<session>:<ip>' = guests added to one room.
CREATE TABLE public.live_guest_rate (
  key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hits integer NOT NULL
);
ALTER TABLE public.live_guest_rate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_guest_rate FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.live_guest_rate TO service_role;

-- 2. PIN lookup: 'ok' (room_id set) | 'not_found' | 'closed' (not open to guests) | 'limited'.
-- The lock serialises one caller, so parallel guesses cannot all pass the block check before any is counted.
CREATE FUNCTION public.live_guest_lookup(p_pin text, p_ip_key text)
RETURNS TABLE (status text, room_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_key text := 'pin:' || p_ip_key;
  v_id uuid;
  v_open boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('live_guest_rate:' || p_ip_key));

  DELETE FROM public.live_guest_rate WHERE key IN (
    SELECT key FROM public.live_guest_rate
    WHERE window_start < now() - interval '1 day'
    LIMIT 100 FOR UPDATE SKIP LOCKED
  );

  IF EXISTS (
    SELECT 1 FROM public.live_guest_rate r
    WHERE r.key = v_key AND r.hits >= 60 AND r.window_start > now() - interval '10 minutes'
  ) THEN
    RETURN QUERY SELECT 'limited'::text, NULL::uuid;
    RETURN;
  END IF;

  SELECT s.id, s.allow_guests INTO v_id, v_open
  FROM public.live_sessions s
  WHERE s.pin = p_pin AND s.phase <> 'ended'
  LIMIT 1;

  IF v_open THEN
    RETURN QUERY SELECT 'ok'::text, v_id;
    RETURN;
  END IF;

  INSERT INTO public.live_guest_rate AS r (key, hits)
  VALUES (v_key, 1)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.window_start > now() - interval '10 minutes' THEN r.hits + 1 ELSE 1 END,
    window_start = CASE WHEN r.window_start > now() - interval '10 minutes' THEN r.window_start ELSE now() END;

  RETURN QUERY SELECT CASE WHEN v_id IS NULL THEN 'not_found' ELSE 'closed' END, NULL::uuid;
END;
$fn$;

REVOKE ALL ON FUNCTION public.live_guest_lookup(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_guest_lookup(text, text) TO service_role;

-- 3. Guest join: 'ok' | 'closed' | 'full' | 'limited'. Joining again only renames the guest and is never counted.
DROP FUNCTION public.live_join_guest(uuid, text, text);

CREATE FUNCTION public.live_join_guest(p_session uuid, p_user text, p_name text, p_ip_key text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_session public.live_sessions%ROWTYPE;
  v_team uuid;
  v_seat_key text := 'seat:' || p_session::text || ':' || p_ip_key;
BEGIN
  IF p_user NOT LIKE 'guest:%' THEN
    RAISE EXCEPTION 'live_join_guest: not a guest id';
  END IF;

  SELECT * INTO v_session FROM public.live_sessions WHERE id = p_session FOR SHARE;
  IF NOT FOUND OR v_session.phase = 'ended' OR NOT v_session.allow_guests THEN RETURN 'closed'; END IF;

  -- One guest at a time per room: keeps both caps and the team balance exact.
  PERFORM pg_advisory_xact_lock(hashtext('live_guest:' || p_session::text));

  UPDATE public.live_players SET display_name = p_name WHERE session_id = p_session AND user_id = p_user;
  IF FOUND THEN RETURN 'ok'; END IF;

  IF (SELECT count(*) FROM public.live_players WHERE session_id = p_session AND account_id IS NULL) >= 100 THEN
    RETURN 'full';
  END IF;

  IF (SELECT r.hits FROM public.live_guest_rate r WHERE r.key = v_seat_key) >= 60 THEN
    RETURN 'limited';
  END IF;

  IF v_session.team_mode THEN
    SELECT t.id INTO v_team
    FROM public.live_teams t
    LEFT JOIN public.live_players p ON p.team_id = t.id AND p.session_id = p_session
    WHERE t.course_id = v_session.course_id
    GROUP BY t.id, t.color_no
    ORDER BY count(p.user_id), t.color_no
    LIMIT 1;
  END IF;

  INSERT INTO public.live_players (session_id, user_id, display_name, team_id)
  VALUES (p_session, p_user, p_name, v_team);

  -- window_start moves with every seat, so the counter outlives the room's play time (12 h cookie).
  INSERT INTO public.live_guest_rate AS r (key, hits)
  VALUES (v_seat_key, 1)
  ON CONFLICT (key) DO UPDATE SET hits = r.hits + 1, window_start = now();

  RETURN 'ok';
END;
$fn$;

REVOKE ALL ON FUNCTION public.live_join_guest(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_join_guest(uuid, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ===========================================================================
-- ROLLBACK. Revert the code first.
-- ===========================================================================
-- BEGIN;
-- DROP FUNCTION public.live_join_guest(uuid, text, text, text);
-- (re-run section 4's CREATE FUNCTION live_join_guest + REVOKE / GRANT from 20261228000000)
-- DROP FUNCTION public.live_guest_lookup(text, text);
-- DROP TABLE public.live_guest_rate;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
