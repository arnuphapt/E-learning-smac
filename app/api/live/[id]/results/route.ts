import { type NextRequest } from "next/server";
import { isStaffRole } from "@/lib/roles";
import { rankRows } from "@/lib/live";
import { json, getLiveCaller, readLiveRows } from "@/lib/live-server";
import { isGuestId } from "@/lib/live-guest";

interface TeamResultRow {
  name: string;
  colorNo: number;
  score: number;
  members: number;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await getLiveCaller(req);
    if (caller.error) return caller.error;
    const { db, callerId, dbUser } = caller;

    const { id } = await params;
    if (!id) {
      return json({ error: "Session id is required" }, 400);
    }

    // 1. Fetch live_sessions
    const { data: sessionRow, error: sErr } = await db
      .from("live_sessions")
      .select("id, title, host_id, total, team_mode, phase, course_id, created_at, ended_at")
      .eq("id", id)
      .maybeSingle();

    if (sErr) throw sErr;
    if (!sessionRow) {
      return json({ error: "Session not found" }, 404);
    }

    // Auth: host of the session or staff
    const isHost = sessionRow.host_id === callerId;
    const isStaff = isStaffRole(dbUser.role);
    if (!isHost && !isStaff) {
      return json({ error: "Forbidden" }, 403);
    }

    // Session must be ended (409 otherwise)
    if (sessionRow.phase !== "ended") {
      return json({ error: "Session is not ended" }, 409);
    }

    // 2. Fetch live_players
    const { data: playersData, error: pErr } = await readLiveRows(() => db
      .from("live_players")
      .select("user_id, display_name, team_id")
      .eq("session_id", id).order("user_id"));
    if (pErr) throw pErr;

    // 3. Fetch live_teams if there are team IDs
    const teamIds = Array.from(
      new Set((playersData || []).map((p) => p.team_id).filter((tId): tId is string => Boolean(tId)))
    );
    const teamsMap = new Map<string, { id: string; name: string; color_no: number }>();
    if (teamIds.length > 0) {
      const { data: tRows, error: tErr } = await db
        .from("live_teams")
        .select("id, name, color_no")
        .in("id", teamIds);
      if (tErr) throw tErr;
      (tRows || []).forEach((t) => teamsMap.set(t.id, t));
    }

    // 4. Aggregate answers in SQL, paging the per-player and per-question totals.
    const [{ data: totals, error: aErr }, { data: questionStats, error: qsErr }] = await Promise.all([
      readLiveRows(() => db.rpc("live_session_rankings", { p_session: id }).order("user_id")),
      readLiveRows(() => db.rpc("live_question_stats", { p_session: id }).order("idx")),
    ]);
    if (aErr) throw aErr;
    if (qsErr) throw qsErr;

    const playerStats = new Map((totals || []).map((row) => [row.user_id, {
      score: Number(row.score), correct: Number(row.correct), ms: Number(row.total_elapsed_ms),
    }]));

    const rawPlayers = (playersData || []).map((p) => {
      const stat = playerStats.get(p.user_id) || { score: 0, correct: 0, ms: 0 };
      const teamObj = p.team_id ? teamsMap.get(p.team_id) : null;
      return {
        userId: p.user_id,
        name: p.display_name,
        team: teamObj ? teamObj.name : null,
        score: stat.score,
        correct: stat.correct,
        totalMs: stat.ms,
      };
    });

    // Sort players by score DESC, then correct DESC, then total time ASC, then name ASC (name only orders full ties)
    rawPlayers.sort(
      (a, b) =>
        b.score - a.score ||
        b.correct - a.correct ||
        a.totalMs - b.totalMs ||
        a.name.localeCompare(b.name, "th")
    );

    // totalMs is only used for ranking; keep it out of the response.
    const players = rankRows(rawPlayers, "score", [{ key: "correct" }, { key: "totalMs", asc: true }])
      .map((p) => ({ userId: p.userId, name: p.name, guest: isGuestId(p.userId), team: p.team, score: p.score, correct: p.correct, rank: p.rank }));

    // 5. Teams: (team_mode only, from live_team_results joined to live_teams)
    let teams: Array<TeamResultRow & { rank: number }> = [];
    if (sessionRow.team_mode) {
      const { data: teamResults, error: trErr } = await db
        .from("live_team_results")
        .select("score, members, team_id")
        .eq("session_id", id);
      if (trErr) throw trErr;

      const resultTeamIds = (teamResults || []).map((tr) => tr.team_id).filter(Boolean);
      const missingTeamIds = resultTeamIds.filter((tId) => !teamsMap.has(tId));
      if (missingTeamIds.length > 0) {
        const { data: missingRows, error: mErr } = await db
          .from("live_teams")
          .select("id, name, color_no")
          .in("id", missingTeamIds);
        if (mErr) throw mErr;
        (missingRows || []).forEach((t) => teamsMap.set(t.id, t));
      }

      // live_team_results.score is capped XP; the page shows game score, so rank on uncapped
      // member totals (same rule as live_standings: round(avg(member totals))).
      const teamTotals = new Map<string, { sum: number; count: number }>();
      for (const p of playersData || []) {
        if (!p.team_id) continue;
        const t = teamTotals.get(p.team_id) || { sum: 0, count: 0 };
        t.sum += playerStats.get(p.user_id)?.score ?? 0;
        t.count += 1;
        teamTotals.set(p.team_id, t);
      }

      const rawTeams: TeamResultRow[] = (teamResults || []).map((tr) => {
        const tInfo = teamsMap.get(tr.team_id);
        const t = teamTotals.get(tr.team_id);
        return {
          name: tInfo?.name || "ทีม",
          colorNo: tInfo?.color_no || 1,
          score: t ? Math.round(t.sum / t.count) : 0,
          members: tr.members,
        };
      });

      rawTeams.sort((a, b) => b.score - a.score || a.colorNo - b.colorNo);
      teams = rankRows(rawTeams, "score");
    }

    // 6. Questions: [{ idx, text, correctPct, answered }] from snapshots and SQL stats.
    const { data: questionsData, error: qErr } = await readLiveRows(() => db
      .from("live_session_questions")
      .select("idx, text")
      .eq("session_id", id)
      .order("idx", { ascending: true }));
    if (qErr) throw qErr;

    const qStats = new Map((questionStats || []).map((row) => [row.idx, {
      answered: Number(row.answered), correct: Number(row.correct),
    }]));

    const questions = (questionsData || []).map((q) => {
      const stat = qStats.get(q.idx) || { answered: 0, correct: 0 };
      const correctPct =
        stat.answered > 0
          ? Math.round((stat.correct / stat.answered) * 100)
          : 0;
      return {
        idx: q.idx,
        text: q.text,
        correctPct,
        answered: stat.answered,
      };
    });

    return json({
      session: {
        title: sessionRow.title,
        created_at: sessionRow.created_at,
        ended_at: sessionRow.ended_at,
        team_mode: sessionRow.team_mode,
        total: sessionRow.total,
      },
      players,
      teams,
      questions,
    });
  } catch (err) {
    console.error("GET /api/live/[id]/results error:", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    return json({ error: message || "Internal server error" }, 500);
  }
}
