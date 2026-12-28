-- Live Quiz guests: people without an account join ONE room with its PIN and a nickname (page /play).
-- Written for Dice to run manually in the Supabase SQL Editor. Do not run via CLI/MCP.
--
-- ROLLOUT ORDER: apply this SQL BEFORE deploying the code of the same commit (the live routes select
-- live_sessions.allow_guests). The old code keeps working after it: every new parameter / column has a default.
--
-- What it does:
--   1. live_sessions.allow_guests boolean NOT NULL DEFAULT false: opt-in per room, never with restrict_to_course.
--   2. A guest is NOT a row in public.users. Its live_players / live_answers.user_id is 'guest:<uuid>', so the
--      user_id -> users FKs are replaced by the same FK (ON DELETE CASCADE) on a generated column account_id, which is
--      user_id for accounts and NULL for guests. Accounts keep exactly the integrity they had.
--   3. live_session_create: 7th parameter p_allow_guests DEFAULT false (body from 20261203000000).
--      The 6-arg version is dropped first, otherwise PostgREST sees two candidates.
--   4. NEW live_join_guest(p_session, p_user, p_name): joins a guest, at most 300 guests per room. In team mode the guest
--      goes to the team with the fewest players in this room and is never written to live_team_members.
--   5. live_move_player (body from 20261108000000): same, a guest is not written to the course roster.
--   6. pet_grant_session (body from 20261205000000): skips guests (no wallet, no egg).
-- Contains DROP CONSTRAINT x2 and DROP FUNCTION x1, all re-created in the same transaction. No data is deleted.
-- Adding the generated columns rewrites live_players and live_answers (short exclusive lock): run while no room is live.
-- RLS: unchanged. Guests get no Supabase JWT; they only reach the /api/play routes (service role).

BEGIN;

-- 1. Opt-in per room
ALTER TABLE public.live_sessions
  ADD COLUMN allow_guests boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT live_sessions_allow_guests_check CHECK (NOT (allow_guests AND restrict_to_course));

-- 2. Players / answers without an account
ALTER TABLE public.live_players
  DROP CONSTRAINT live_players_user_id_fkey,
  ADD COLUMN account_id text GENERATED ALWAYS AS (CASE WHEN user_id LIKE 'guest:%' THEN NULL ELSE user_id END) STORED,
  ADD CONSTRAINT live_players_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id) ON DELETE CASCADE;
CREATE INDEX live_players_account_id_idx ON public.live_players (account_id);

ALTER TABLE public.live_answers
  DROP CONSTRAINT live_answers_user_id_fkey,
  ADD COLUMN account_id text GENERATED ALWAYS AS (CASE WHEN user_id LIKE 'guest:%' THEN NULL ELSE user_id END) STORED,
  ADD CONSTRAINT live_answers_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.users(id) ON DELETE CASCADE;
CREATE INDEX live_answers_account_id_idx ON public.live_answers (account_id);

-- 3. live_session_create with p_allow_guests
DROP FUNCTION public.live_session_create(text, uuid, text, text, boolean, boolean);

CREATE FUNCTION public.live_session_create(
  p_host text,
  p_quiz uuid,
  p_course text,
  p_pin text,
  p_team_mode boolean DEFAULT false,
  p_restrict boolean DEFAULT true,
  p_allow_guests boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_title text;
  v_total integer;
  v_session_id uuid;
BEGIN
  SELECT title INTO v_title
  FROM public.live_quizzes
  WHERE id = p_quiz;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quiz % not found', p_quiz;
  END IF;

  SELECT count(*) INTO v_total
  FROM public.live_quiz_questions
  WHERE quiz_id = p_quiz;

  IF v_total = 0 THEN
    RAISE EXCEPTION 'Quiz % has no questions', p_quiz;
  END IF;

  INSERT INTO public.live_sessions (
    pin,
    host_id,
    quiz_id,
    title,
    total,
    course_id,
    team_mode,
    restrict_to_course,
    allow_guests,
    phase,
    current_index
  ) VALUES (
    p_pin,
    p_host,
    p_quiz,
    v_title,
    v_total,
    p_course,
    COALESCE(p_team_mode, false),
    COALESCE(p_restrict, true),
    COALESCE(p_allow_guests, false),
    'lobby',
    -1
  ) RETURNING id INTO v_session_id;

  INSERT INTO public.live_session_questions (
    session_id,
    idx,
    text,
    choices,
    answer,
    time_limit_sec,
    points
  )
  SELECT
    v_session_id,
    (row_number() OVER (ORDER BY no)) - 1,
    text,
    choices,
    answer,
    time_limit_sec,
    points
  FROM public.live_quiz_questions
  WHERE quiz_id = p_quiz
  ORDER BY no;

  RETURN v_session_id;
END;
$fn$;

REVOKE ALL ON FUNCTION public.live_session_create(text, uuid, text, text, boolean, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_session_create(text, uuid, text, text, boolean, boolean, boolean) TO service_role;

-- 4. Guest join: 'ok' | 'closed' (ended or not open to guests) | 'full'. Joining again only renames the guest.
CREATE FUNCTION public.live_join_guest(p_session uuid, p_user text, p_name text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_session public.live_sessions%ROWTYPE;
  v_team uuid;
BEGIN
  IF p_user NOT LIKE 'guest:%' THEN
    RAISE EXCEPTION 'live_join_guest: not a guest id';
  END IF;

  SELECT * INTO v_session FROM public.live_sessions WHERE id = p_session FOR SHARE;
  IF NOT FOUND OR v_session.phase = 'ended' OR NOT v_session.allow_guests THEN RETURN 'closed'; END IF;

  -- One guest at a time per room: keeps the cap and the team balance exact.
  PERFORM pg_advisory_xact_lock(hashtext('live_guest:' || p_session::text));

  UPDATE public.live_players SET display_name = p_name WHERE session_id = p_session AND user_id = p_user;
  IF FOUND THEN RETURN 'ok'; END IF;

  IF (SELECT count(*) FROM public.live_players WHERE session_id = p_session AND account_id IS NULL) >= 300 THEN
    RETURN 'full';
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
  RETURN 'ok';
END;
$fn$;

REVOKE ALL ON FUNCTION public.live_join_guest(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_join_guest(uuid, text, text) TO service_role;

-- 5. live_move_player: a guest never enters the course roster (grants are kept by CREATE OR REPLACE)
CREATE OR REPLACE FUNCTION public.live_move_player(p_session uuid, p_user text, p_team uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_session public.live_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_session FROM public.live_sessions WHERE id = p_session FOR UPDATE;
  IF NOT FOUND OR v_session.phase <> 'lobby' THEN RETURN 'closed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.live_teams WHERE id = p_team AND course_id = v_session.course_id) THEN
    RETURN 'invalid';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.live_players WHERE session_id = p_session AND user_id = p_user) THEN
    RETURN 'not_player';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('live_team:' || v_session.course_id));
  -- The course roster is for accounts only; a guest changes team for this session.
  IF p_user NOT LIKE 'guest:%' THEN
    INSERT INTO public.live_team_members (course_id, user_id, team_id)
    VALUES (v_session.course_id, p_user, p_team)
    ON CONFLICT (course_id, user_id) DO UPDATE SET team_id = EXCLUDED.team_id;
  END IF;
  UPDATE public.live_players SET team_id = p_team WHERE session_id = p_session AND user_id = p_user;
  RETURN 'ok';
END;
$fn$;

-- 6. pet_grant_session: accounts only (grants are kept by CREATE OR REPLACE)
CREATE OR REPLACE FUNCTION public.pet_grant_session(p_session uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  r record;
  v_credited integer := 0;
BEGIN
  FOR r IN
    SELECT p.user_id, COALESCE(SUM(a.points), 0)::integer AS pts
    FROM public.live_players p
    LEFT JOIN public.live_answers a
      ON a.session_id = p.session_id
     AND a.user_id = p.user_id
    WHERE p.session_id = p_session
      AND p.account_id IS NOT NULL -- guests have no account, so no wallet
    GROUP BY p.user_id
    ORDER BY p.user_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('pet:' || r.user_id, 0));

    INSERT INTO public.pet_point_grants (session_id, user_id, points)
    VALUES (p_session, r.user_id, r.pts)
    ON CONFLICT (session_id, user_id) DO NOTHING;

    IF FOUND THEN
      INSERT INTO public.pet_wallets AS w (user_id, balance, lifetime)
      VALUES (r.user_id, r.pts, r.pts)
      ON CONFLICT (user_id) DO UPDATE
        SET balance = w.balance + EXCLUDED.balance,
            lifetime = w.lifetime + EXCLUDED.lifetime,
            updated_at = now();
      v_credited := v_credited + 1;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.pets WHERE user_id = r.user_id) THEN
      INSERT INTO public.pets (user_id, source) VALUES (r.user_id, 'first_join');
    END IF;
  END LOOP;

  RETURN v_credited;
END;
$fn$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ===========================================================================
-- ROLLBACK. Revert the code first. Deletes every guest player and answer.
-- ===========================================================================
-- BEGIN;
-- DROP FUNCTION public.live_join_guest(uuid, text, text);
-- (re-run the old live_move_player body from 20261108000000 and pet_grant_session from 20261205000000, CREATE OR REPLACE)
-- DROP FUNCTION public.live_session_create(text, uuid, text, text, boolean, boolean, boolean);
-- (re-run section 1's CREATE FUNCTION live_session_create + REVOKE / GRANT from 20261203000000)
-- DELETE FROM public.live_answers WHERE account_id IS NULL;
-- DELETE FROM public.live_players WHERE account_id IS NULL;
-- ALTER TABLE public.live_answers DROP COLUMN account_id,
--   ADD CONSTRAINT live_answers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
-- ALTER TABLE public.live_players DROP COLUMN account_id,
--   ADD CONSTRAINT live_players_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
-- ALTER TABLE public.live_sessions DROP COLUMN allow_guests;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
