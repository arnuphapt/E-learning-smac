-- Live Quiz ranking tiebreak: score DESC, correct answers DESC, total answer time ASC.
-- Written for Dice to run manually in the Supabase SQL Editor. Do not run via CLI/MCP.
--
-- Why: since points were scaled down (20261128000000_points_scale_down.sql) the speed component of the score is
--   rounded away, so equal totals are common and every tied player was shown as rank 1. Scores and wallet points
--   are NOT changed by this migration.
--
-- What it does:
--   1. live_answers: ADD COLUMN elapsed_ms integer NULL (CHECK >= 0). Answers made before this migration stay NULL
--      (the elapsed time cannot be rebuilt: live_sessions.question_started_at is overwritten per question).
--   2. live_answer_submit: redefined from its latest body (20261126000000_live_quiz_points.sql; 20261128000000 did
--      not redefine it). Same signature, same checks/score formula; the INSERT additionally stores
--      elapsed_ms = round(v_elapsed) (already clamped to 0..limit) for EVERY answer, correct or wrong.
--   3. NEW function live_session_rankings(p_session): one row per player with score, correct and total_elapsed_ms.
--      Single source of the tiebreak numbers; used by live_standings below and by the results/history routes.
--        total_elapsed_ms = SUM over every live_session_questions row of the session of
--                             coalesce(answer.elapsed_ms, question.time_limit_sec * 1000)
--      i.e. a question the player did not answer, and an old answer whose elapsed_ms is NULL, count as the FULL
--      time limit of that question, so skipping is never faster than answering. Questions not reached yet count
--      the same for everybody, so they do not change the order between players who answered the same questions.
--   4. live_standings: redefined from 20261126010000_live_standings_rpc.sql. Same signature and return shape.
--      rank = rank() OVER (ORDER BY score DESC, correct DESC, total_elapsed_ms ASC): players share a rank only if
--      all three are equal. top 5 order = score DESC, correct DESC, total_elapsed_ms ASC, joined_at, user_id.
--      Everything else (team board = round(avg(member scores)), grants, search_path) is unchanged.
--      Team ranking is unchanged (still by team score only, rankRows in the routes).
--
-- SECURITY DEFINER, search_path = '', callable by service_role only (same as the originals).

BEGIN;

-- 1. elapsed_ms on live_answers
ALTER TABLE public.live_answers
  ADD COLUMN elapsed_ms integer NULL,
  ADD CONSTRAINT live_answers_elapsed_ms_check CHECK (elapsed_ms IS NULL OR elapsed_ms >= 0);


-- 2. live_answer_submit: also store elapsed_ms
CREATE OR REPLACE FUNCTION public.live_answer_submit(
  p_session uuid, p_user text, p_idx integer, p_chosen text, p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_session public.live_sessions%ROWTYPE;
  v_question public.live_session_questions%ROWTYPE;
  v_correct boolean;
  v_elapsed numeric;
  v_limit numeric;
  v_points integer;
BEGIN
  SELECT * INTO v_session FROM public.live_sessions WHERE id = p_session FOR SHARE;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.live_players WHERE session_id = p_session AND user_id = p_user
  ) THEN RETURN 'not_player'; END IF;
  IF v_session.phase <> 'question' OR v_session.current_index IS DISTINCT FROM p_idx THEN
    RETURN 'closed';
  END IF;
  IF p_now IS NULL OR v_session.question_started_at IS NULL OR v_session.question_deadline_at IS NULL THEN
    RETURN 'closed';
  END IF;
  IF p_now > v_session.question_deadline_at + interval '500 milliseconds' THEN RETURN 'late'; END IF;
  SELECT * INTO v_question FROM public.live_session_questions WHERE session_id = p_session AND idx = p_idx;
  IF NOT FOUND THEN RETURN 'invalid'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_question.choices) AS c WHERE c->>'id' = p_chosen
  ) THEN RETURN 'invalid'; END IF;
  v_correct := p_chosen = v_question.answer;
  v_limit := v_question.time_limit_sec * 1000;
  v_elapsed := greatest(0, least(extract(epoch FROM (p_now - v_session.question_started_at)) * 1000, v_limit));
  -- Keep this formula in sync with lib/live.js scorePoints.
  v_points := CASE WHEN v_correct THEN round(v_question.points * (1 - (v_elapsed / v_limit) / 2))::integer ELSE 0 END;
  INSERT INTO public.live_answers (session_id, question_idx, user_id, chosen, correct, points, answered_at, elapsed_ms)
  VALUES (p_session, p_idx, p_user, p_chosen, v_correct, v_points, p_now, round(v_elapsed)::integer)
  ON CONFLICT (session_id, question_idx, user_id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  RETURN 'ok';
END;
$fn$;

REVOKE ALL ON FUNCTION public.live_answer_submit(uuid, text, integer, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_answer_submit(uuid, text, integer, text, timestamptz) TO service_role;


-- 3. live_session_rankings: per-player tiebreak numbers (one row per live_players row)
CREATE FUNCTION public.live_session_rankings(p_session uuid)
RETURNS TABLE (user_id text, score bigint, correct bigint, total_elapsed_ms bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT p.user_id,
         coalesce(sum(a.points), 0)::bigint,
         count(*) FILTER (WHERE a.correct),
         coalesce(sum(coalesce(a.elapsed_ms, q.time_limit_sec * 1000)), 0)::bigint
  FROM public.live_players p
  LEFT JOIN public.live_session_questions q ON q.session_id = p.session_id
  LEFT JOIN public.live_answers a
    ON a.session_id = p.session_id AND a.question_idx = q.idx AND a.user_id = p.user_id
  WHERE p.session_id = p_session
  GROUP BY p.user_id;
$fn$;

REVOKE ALL ON FUNCTION public.live_session_rankings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_session_rankings(uuid) TO service_role;


-- 4. live_standings: rank/order by score, correct, total time
CREATE OR REPLACE FUNCTION public.live_standings(p_session uuid, p_user text)
RETURNS TABLE (
  player_count integer,
  me_score bigint,
  me_rank integer,
  me_team_id uuid,
  top jsonb,
  teams jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $fn$
  WITH s AS (
    SELECT ls.course_id, ls.team_mode FROM public.live_sessions ls WHERE ls.id = p_session
  ),
  totals AS (
    SELECT p.user_id, p.display_name, p.joined_at, p.team_id,
           r.score, r.correct, r.total_elapsed_ms
    FROM public.live_players p
    JOIN public.live_session_rankings(p_session) r ON r.user_id = p.user_id
    WHERE p.session_id = p_session
  ),
  ranked AS (
    SELECT t.*, rank() OVER (ORDER BY t.score DESC, t.correct DESC, t.total_elapsed_ms ASC)::integer AS rnk FROM totals t
  )
  SELECT
    (SELECT count(*) FROM totals)::integer,
    coalesce((SELECT r.score FROM ranked r WHERE r.user_id = p_user), 0)::bigint,
    (SELECT r.rnk FROM ranked r WHERE r.user_id = p_user),
    (SELECT r.team_id FROM ranked r WHERE r.user_id = p_user),
    (
      SELECT coalesce(
        jsonb_agg(
          jsonb_build_object('userId', x.user_id, 'name', x.display_name, 'score', x.score, 'rank', x.rnk)
          ORDER BY x.score DESC, x.correct DESC, x.total_elapsed_ms, x.joined_at, x.user_id
        ),
        '[]'::jsonb
      )
      FROM (
        SELECT r.* FROM ranked r
        ORDER BY r.score DESC, r.correct DESC, r.total_elapsed_ms, r.joined_at, r.user_id LIMIT 5
      ) x
    ),
    CASE WHEN (SELECT s.team_mode FROM s) THEN (
      SELECT coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', t.id, 'name', t.name, 'colorNo', t.color_no,
            'score', coalesce(m.score, 0), 'members', coalesce(m.members, 0)
          )
          ORDER BY t.color_no
        ),
        '[]'::jsonb
      )
      FROM public.live_teams t
      LEFT JOIN (
        SELECT g.team_id, round(avg(g.score))::integer AS score, count(*)::integer AS members
        FROM totals g WHERE g.team_id IS NOT NULL GROUP BY g.team_id
      ) m ON m.team_id = t.id
      WHERE t.course_id = (SELECT s.course_id FROM s)
    ) END;
$fn$;

REVOKE ALL ON FUNCTION public.live_standings(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_standings(uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ===========================================================================
-- ROLLBACK. Run top to bottom. Restore the old live_answer_submit body from 20261126000000_live_quiz_points.sql
-- and the old live_standings body from 20261126010000_live_standings_rpc.sql (CREATE OR REPLACE) BEFORE dropping
-- the column/function below. Revert the routes first.
-- ===========================================================================
-- BEGIN;
-- (re-run the two old CREATE OR REPLACE bodies here)
-- DROP FUNCTION IF EXISTS public.live_session_rankings(uuid);
-- ALTER TABLE public.live_answers DROP CONSTRAINT live_answers_elapsed_ms_check;
-- ALTER TABLE public.live_answers DROP COLUMN elapsed_ms;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
