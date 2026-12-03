-- Remove the dragon system and live hubs, back to the pre-dragon live quiz schema.
-- Written for Dice to run manually in the Supabase SQL Editor (dev first). Do not run via CLI/MCP without confirmation.
-- NOTE: Contains DROP FUNCTION / DROP TABLE / DROP COLUMN (data loss). No CASCADE is used.
--
-- Kept: the points scale 1..50 (20261128000000_points_scale_down.sql), team XP cap 10 per answer.
-- Removed (from 20261126030000 .. 20261128000000):
--   functions: live_session_create (7-arg hub overload), dragon_hub_scene, dragon_hatch, dragon_buy_egg,
--              dragon_set_partner, dragon_grant_first_egg, dragon_grant_session, dragon_pick_weighted_species,
--              dragon_egg_price, dragon_growth_thresholds, dragon_points_cap
--   tables:    dragon_point_grants, dragon_wallets, dragons, dragon_species, live_hub_members, live_hubs
--              (their RLS policies and indexes go with them)
--   column:    live_sessions.hub_id (+ live_sessions_hub_id_idx)
-- Recreated:   live_session_create (6-arg, body from 20261126000000), live_session_end (no dragon grant).
--
-- ROLLBACK: not possible from this file. Dragon, wallet, grant and hub rows are deleted for good and live_sessions.hub_id
-- is lost. To get the schema back, re-run 20261126030000 .. 20261128000000 (empty tables only); restore data from a backup.

BEGIN;

-- ===========================================================================
-- 1. live_session_create: back to the 6-arg signature
-- ===========================================================================

DROP FUNCTION public.live_session_create(text, uuid, text, text, uuid, boolean, boolean);

CREATE FUNCTION public.live_session_create(
  p_host text,
  p_quiz uuid,
  p_course text,
  p_pin text,
  p_team_mode boolean DEFAULT false,
  p_restrict boolean DEFAULT true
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

REVOKE ALL ON FUNCTION public.live_session_create(text, uuid, text, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_session_create(text, uuid, text, text, boolean, boolean) TO service_role;

-- ===========================================================================
-- 2. live_session_end: points_scale_down body (team XP cap 10) without the dragon grant
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.live_session_end(p_session uuid, p_expected_phase text, p_expected_index integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_team_mode boolean;
  v_current_index integer;
  v_phase text;
BEGIN
  SELECT phase, team_mode, current_index
  INTO v_phase, v_team_mode, v_current_index
  FROM public.live_sessions
  WHERE id = p_session
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'conflict';
  END IF;

  IF v_phase <> 'ended' THEN
    IF v_phase IS DISTINCT FROM p_expected_phase OR v_current_index IS DISTINCT FROM p_expected_index THEN
      RETURN 'conflict';
    END IF;
    UPDATE public.live_sessions
    SET phase = 'ended',
        ended_at = now()
    WHERE id = p_session;
  END IF;

  -- คำนวณผลทีมเฉพาะเมื่อเปิดโหมดทีมและห้องเริ่มเล่นแล้วอย่างน้อย 1 ข้อ
  IF v_team_mode IS TRUE AND v_current_index >= 0 THEN
    WITH team_players AS (
      SELECT
        p.team_id,
        p.user_id,
        COALESCE(SUM(least(COALESCE(a.points, 0), 10)), 0)::numeric AS player_total
      FROM public.live_players p
      LEFT JOIN public.live_answers a
        ON a.session_id = p.session_id
       AND a.user_id = p.user_id
      WHERE p.session_id = p_session
        AND p.team_id IS NOT NULL
      GROUP BY p.team_id, p.user_id
    ),
    team_agg AS (
      SELECT
        team_id,
        round(avg(player_total))::integer AS score,
        count(*)::integer AS members
      FROM team_players
      GROUP BY team_id
    )
    INSERT INTO public.live_team_results (session_id, team_id, score, members)
    SELECT
      p_session,
      team_id,
      score,
      members
    FROM team_agg
    ON CONFLICT (session_id, team_id) DO NOTHING;
  END IF;

  RETURN 'ok';
END;
$fn$;

REVOKE ALL ON FUNCTION public.live_session_end(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_session_end(uuid, text, integer) TO service_role;

-- ===========================================================================
-- 3. Drop dragon functions
-- ===========================================================================

DROP FUNCTION public.dragon_hub_scene(uuid, integer);
DROP FUNCTION public.dragon_hatch(text, uuid);
DROP FUNCTION public.dragon_buy_egg(text);
DROP FUNCTION public.dragon_set_partner(text, uuid);
DROP FUNCTION public.dragon_grant_first_egg(text);
DROP FUNCTION public.dragon_grant_session(uuid);
DROP FUNCTION public.dragon_pick_weighted_species();
DROP FUNCTION public.dragon_egg_price();
DROP FUNCTION public.dragon_growth_thresholds();
DROP FUNCTION public.dragon_points_cap();

-- ===========================================================================
-- 4. Drop dragon + hub tables (FK order: grants -> dragons -> species; members -> hubs)
-- ===========================================================================

DROP TABLE public.dragon_point_grants;
DROP TABLE public.dragon_wallets;
DROP TABLE public.dragons;
DROP TABLE public.dragon_species;
DROP TABLE public.live_hub_members;

DROP INDEX public.live_sessions_hub_id_idx;
ALTER TABLE public.live_sessions DROP COLUMN hub_id;

DROP TABLE public.live_hubs;

NOTIFY pgrst, 'reload schema';

COMMIT;
