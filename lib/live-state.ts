import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { rankRows, teamScore } from "@/lib/live";
import { liveCache } from "@/lib/live-cache";
import { readLiveRows } from "@/lib/live-server";
import { petAssetUrl } from "@/lib/pet-asset-path";
import type { PetDb } from "@/lib/pets";

interface LiveSessionInfo {
  id: string;
  course_id: string;
  team_mode: boolean;
  phase: string;
  current_index: number;
}

interface TeamSummary {
  id: string;
  name: string;
  colorNo: number;
}

async function loadTeams(db: SupabaseClient<Database>, courseId: string): Promise<TeamSummary[]> {
  const { data, error } = await db
    .from("live_teams")
    .select("id, name, color_no")
    .eq("course_id", courseId)
    .order("color_no", { ascending: true });
  if (error) throw error;
  return (data || []).map((t) => ({ id: t.id, name: t.name, colorNo: t.color_no }));
}

// What a player sees in the lobby: the head count and their own team.
async function loadLobby(db: SupabaseClient<Database>, session: LiveSessionInfo) {
  const [teams, { data: rows, error }] = await Promise.all([
    session.team_mode ? loadTeams(db, session.course_id) : Promise.resolve([] as TeamSummary[]),
    readLiveRows(() => db
      .from("live_players")
      .select("user_id, team_id")
      .eq("session_id", session.id)
      .order("joined_at", { ascending: true })
      .order("user_id")),
  ]);
  if (error) throw error;
  return { teams, teamOf: new Map((rows || []).map((r) => [r.user_id, r.team_id])) };
}

// 1 s: players still join, change team and get renamed in the lobby.
const lobbyCache = liveCache<Awaited<ReturnType<typeof loadLobby>>>(1000, 200);

async function getLobbyState(
  db: SupabaseClient<Database>,
  session: LiveSessionInfo,
  { isHost, callerId }: { isHost: boolean; callerId: string }
): Promise<{ phaseState: Record<string, unknown>; phaseMe: Record<string, unknown> }> {
  if (!isHost) {
    const { teams, teamOf } = await lobbyCache.getWith(session.id, () => loadLobby(db, session), (l) => l.teamOf.has(callerId));
    return {
      phaseState: { players: teamOf.size },
      phaseMe: session.team_mode ? { team: teams.find((t) => t.id === teamOf.get(callerId)) ?? null } : {},
    };
  }

  // The host always reads fresh.
  const [teamList, { data: rows, error }] = await Promise.all([
    session.team_mode ? loadTeams(db, session.course_id) : Promise.resolve(null),
    readLiveRows(() => db
      .from("live_players")
      .select("user_id, display_name, joined_at, team_id")
      .eq("session_id", session.id)
      .order("joined_at", { ascending: true })
      .order("user_id")),
  ]);
  if (error) throw error;

  const players = rows || [];
  const teams = teamList?.map((t) => ({
    ...t,
    players: players.filter((p) => p.team_id === t.id).map((p) => ({
      userId: p.user_id,
      name: p.display_name,
    })),
  }));

  return {
    phaseState: {
      players: players.map((r) => ({
        userId: r.user_id,
        name: r.display_name,
        joinedAt: r.joined_at,
      })),
      ...(teams ? { teams } : {}),
    },
    phaseMe: {},
  };
}

// Room-wide standings with the numbers, order and ties of the live_standings SQL (20261206000000_live_tiebreak.sql),
// built once per room instead of once per caller. Keep the two in step.
async function loadStandings(db: SupabaseClient<Database>, session: LiveSessionInfo) {
  const [totals, players, teams] = await Promise.all([
    readLiveRows(() => db.rpc("live_session_rankings", { p_session: session.id }).order("user_id")),
    // Ordered by the DB, and rankRows is stable: full ties keep the SQL's joined_at, user_id order.
    readLiveRows(() => db
      .from("live_players")
      .select("user_id, display_name, team_id")
      .eq("session_id", session.id)
      .order("joined_at", { ascending: true })
      .order("user_id")),
    session.team_mode ? loadTeams(db, session.course_id) : Promise.resolve([] as TeamSummary[]),
  ]);
  if (totals.error) throw totals.error;
  if (players.error) throw players.error;

  const totalOf = new Map(totals.data.map((r) => [r.user_id, r]));
  const ranked = rankRows(
    players.data.flatMap((p) => {
      const t = totalOf.get(p.user_id);
      return t
        ? [{
            userId: p.user_id,
            name: p.display_name,
            teamId: p.team_id,
            score: Number(t.score),
            correct: Number(t.correct),
            elapsedMs: Number(t.total_elapsed_ms),
          }]
        : [];
    }),
    "score",
    [{ key: "correct" }, { key: "elapsedMs", asc: true }]
  );

  return {
    players: new Map(ranked.map((p) => [p.userId, p])),
    top5: ranked.slice(0, 5).map(({ userId, name, score, rank }) => ({ userId, name, score, rank })),
    teams,
    teamBoard: rankRows(
      teams.map((t) => {
        const scores = ranked.filter((p) => p.teamId === t.id).map((p) => p.score);
        return { ...t, score: teamScore(scores), members: scores.length };
      }),
      "score"
    ),
  };
}

function standingsFor(room: Awaited<ReturnType<typeof loadStandings>>, callerId: string) {
  const me = room.players.get(callerId);
  const myTeam = me?.teamId ? room.teams.find((t) => t.id === me.teamId) : undefined;
  return {
    playerCount: room.players.size,
    top5: room.top5,
    top3: room.top5.slice(0, 3),
    meTotalScore: me?.score ?? 0,
    meRank: me?.rank ?? null,
    teams: room.teams,
    teamBoard: room.teamBoard,
    meTeam: myTeam ? { ...myTeam, rank: room.teamBoard.find((t) => t.id === myTeam.id)?.rank ?? null } : null,
  };
}

// Session questions are a snapshot taken at room creation and never updated. The row holds `answer`: each phase
// copies out only what it may send.
async function loadQuestion(db: SupabaseClient<Database>, session: LiveSessionInfo) {
  const { data, error } = await db
    .from("live_session_questions")
    .select("text, choices, time_limit_sec, answer")
    .eq("session_id", session.id)
    .eq("idx", session.current_index)
    .maybeSingle();
  if (error) throw error;
  return data;
}

const questionCache = liveCache<Awaited<ReturnType<typeof loadQuestion>>>(10 * 60 * 1000, 500);
const getQuestion = (db: SupabaseClient<Database>, session: LiveSessionInfo) =>
  questionCache.get(`${session.id}:${session.current_index}`, () => loadQuestion(db, session));

// reveal / leaderboard / ended: answers are closed (live_answer_submit needs phase 'question' under a lock on the
// session row), so only names can still change.
async function loadRoom(db: SupabaseClient<Database>, session: LiveSessionInfo) {
  const reveal = session.phase === "reveal";
  const [standings, stats, answers] = await Promise.all([
    loadStandings(db, session),
    reveal
      ? db.rpc("live_question_stats", { p_session: session.id }).eq("idx", session.current_index).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    reveal
      ? readLiveRows(() => db
          .from("live_answers")
          .select("user_id, chosen, correct, points")
          .eq("session_id", session.id)
          .eq("question_idx", session.current_index)
          .order("user_id"))
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (stats.error) throw stats.error;
  if (answers.error) throw answers.error;
  return {
    standings,
    questionStats: stats.data,
    answers: new Map((answers.data || []).map((a) => [a.user_id, a])),
  };
}

// 5 s: a late joiner, a rejoin under a new name or a team rename can still change what is shown.
const roomCache = liveCache<Awaited<ReturnType<typeof loadRoom>>>(5000, 100);
const getRoom = (db: SupabaseClient<Database>, session: LiveSessionInfo, callerId: string, isHost: boolean) =>
  roomCache.getWith(
    `${session.id}:${session.phase}:${session.current_index}`,
    () => loadRoom(db, session),
    (room) => isHost || room.standings.players.has(callerId)
  );

// Host podium only: partner model URL per top-3 user (userId -> modelUrl). Users without a hatched partner are omitted.
async function loadPodiumPartners(db: SupabaseClient<Database>, userIds: string[]): Promise<Record<string, string>> {
  if (!userIds.length) return {};
  const petDb = db as unknown as PetDb;
  const { data: pets, error } = await petDb
    .from("pets")
    .select("user_id, species_id")
    .eq("is_partner", true)
    .not("hatched_at", "is", null)
    .in("user_id", userIds);
  if (error) throw error;
  const rows = (pets ?? []) as { user_id: string; species_id: string | null }[];
  const speciesIds = [...new Set(rows.map((r) => r.species_id).filter((s): s is string => !!s))];
  if (!speciesIds.length) return {};
  const { data: species, error: sErr } = await petDb.from("pet_species").select("id, model_path").in("id", speciesIds);
  if (sErr) throw sErr;
  const pathById = new Map(((species ?? []) as { id: string; model_path: string }[]).map((s) => [s.id, s.model_path]));
  const out: Record<string, string> = {};
  for (const r of rows) {
    const path = r.species_id ? pathById.get(r.species_id) : undefined;
    if (path) out[r.user_id] = petAssetUrl(path);
  }
  return out;
}

// Only `true` is kept. No route or function removes a player from a room (only account / session deletion cascades).
const memberCache = liveCache<boolean>(10 * 60 * 1000, 5000);

async function isPlayer(db: SupabaseClient<Database>, sessionId: string, userId: string): Promise<boolean> {
  const { data, error } = await db
    .from("live_players")
    .select("user_id")
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

async function getQuestionTeam(
  db: SupabaseClient<Database>,
  sessionId: string,
  callerId: string
): Promise<TeamSummary | null> {
  const { data: player, error: pErr } = await db.from("live_players")
    .select("team_id").eq("session_id", sessionId).eq("user_id", callerId).maybeSingle();
  if (pErr) throw pErr;
  if (!player?.team_id) return null;

  const { data: team, error: tErr } = await db
    .from("live_teams")
    .select("id, name, color_no")
    .eq("id", player.team_id)
    .maybeSingle();
  if (tErr) throw tErr;
  if (!team) return null;
  return { id: team.id, name: team.name, colorNo: team.color_no };
}

/** State of one live room as seen by `callerId` (host, player or guest). null = no such room, or the caller is not in it. */
export async function loadLiveState(
  db: SupabaseClient<Database>,
  id: string,
  callerId: string
): Promise<Record<string, unknown> | null> {
  const { data: session, error: sErr } = await db
    .from("live_sessions")
    .select(
      "id, title, pin, phase, total, current_index, team_mode, restrict_to_course, allow_guests, host_id, course_id, question_started_at, question_deadline_at"
    )
    .eq("id", id)
    .maybeSingle();
  if (sErr) throw sErr;
  if (!session) return null;

  // The session row above is never cached: a client refetching right after a phase change must see the new phase.
  const isHost = session.host_id === callerId;
  if (!isHost && !(await memberCache.get(`${session.id}:${callerId}`, () => isPlayer(db, session.id, callerId)))) {
    return null;
  }

  let phaseState: Record<string, unknown> = {};
  let phaseMe: Record<string, unknown> = {};

  switch (session.phase) {
    case "lobby": {
      const lobbyData = await getLobbyState(db, session, { isHost, callerId });
      phaseState = lobbyData.phaseState;
      phaseMe = lobbyData.phaseMe;
      break;
    }

    case "question": {
      const [
        qData,
        { data: myAnswers, error: myErr },
        { count: answeredCount, error: aErr },
        { count: playerCount, error: pErr },
        meTeam,
      ] = await Promise.all([
        getQuestion(db, session),
        db.from("live_answers").select("question_idx, chosen, points")
          .eq("session_id", session.id).eq("user_id", callerId)
          .lte("question_idx", session.current_index),
        isHost
          ? db.from("live_answers").select("*", { count: "exact", head: true })
              .eq("session_id", session.id).eq("question_idx", session.current_index)
          : Promise.resolve({ count: null as number | null, error: null }),
        isHost
          ? db.from("live_players").select("*", { count: "exact", head: true }).eq("session_id", session.id)
          : Promise.resolve({ count: null as number | null, error: null }),
        session.team_mode && !isHost ? getQuestionTeam(db, session.id, callerId) : Promise.resolve(null),
      ]);
      if (myErr) throw myErr;
      if (aErr) throw aErr;
      if (pErr) throw pErr;

      phaseState = {
        index: session.current_index,
        total: session.total,
        deadline: session.question_deadline_at
          ? new Date(session.question_deadline_at).toISOString()
          : null,
        now: new Date().toISOString(),
        question: qData
          ? {
              text: qData.text,
              choices: qData.choices,
              time_limit_sec: qData.time_limit_sec,
            }
          : null,
        ...(isHost ? { answeredCount: answeredCount ?? 0, playerCount: playerCount ?? 0 } : {}),
      };

      const myAnswer = myAnswers?.find((r) => r.question_idx === session.current_index);
      const totalScore = !isHost
        ? (myAnswers || []).reduce((sum, r) => sum + (r === myAnswer ? 0 : Number(r.points) || 0), 0)
        : undefined;

      phaseMe = {
        answered: !!myAnswer,
        chosen: myAnswer ? myAnswer.chosen : null,
        ...(!isHost ? { totalScore } : {}),
        ...(session.team_mode && !isHost ? { team: meTeam } : {}),
      };
      break;
    }

    case "reveal": {
      const [qData, room] = await Promise.all([
        getQuestion(db, session),
        getRoom(db, session, callerId, isHost),
      ]);
      const standings = standingsFor(room.standings, callerId);
      const questionStats = room.questionStats;
      const myAnswer = room.answers.get(callerId);

      const distribution: Record<string, number> = {};
      if (qData && Array.isArray(qData.choices)) {
        for (const rawC of qData.choices) {
          const cid =
            rawC && typeof rawC === "object" && !Array.isArray(rawC)
              ? (rawC as { id?: unknown }).id
              : undefined;
          if (typeof cid === "string" && cid) distribution[cid] = 0;
        }
      }
      if (
        questionStats?.choice_counts &&
        typeof questionStats.choice_counts === "object" &&
        !Array.isArray(questionStats.choice_counts)
      ) {
        Object.assign(distribution, questionStats.choice_counts);
      }

      let teamCorrect: Record<string, boolean> | undefined = undefined;
      let teams: TeamSummary[] | undefined = undefined;
      let meTeam: TeamSummary | undefined = undefined;

      if (session.team_mode) {
        const rawTeamStats =
          questionStats?.team_stats &&
          typeof questionStats.team_stats === "object" &&
          !Array.isArray(questionStats.team_stats)
            ? (questionStats.team_stats as Record<string, unknown>)
            : null;

        teamCorrect = {};
        for (const { id: tid } of standings.teams) {
          const rawStat = rawTeamStats?.[tid];
          const stat =
            rawStat && typeof rawStat === "object" && !Array.isArray(rawStat)
              ? (rawStat as { members?: unknown; correct?: unknown })
              : null;
          teamCorrect[tid] =
            !!stat && Number(stat.members) > 0 && Number(stat.correct) > Number(stat.members) / 2;
        }

        teams = standings.teams;
        if (standings.meTeam) {
          const { id, name, colorNo } = standings.meTeam;
          meTeam = { id, name, colorNo };
        }
      }

      phaseState = {
        index: session.current_index,
        total: session.total,
        deadline: session.question_deadline_at
          ? new Date(session.question_deadline_at).toISOString()
          : null,
        now: new Date().toISOString(),
        question: qData
          ? {
              text: qData.text,
              choices: qData.choices,
              time_limit_sec: qData.time_limit_sec,
              answer: qData.answer,
            }
          : null,
        answer: qData ? qData.answer : null,
        distribution,
        ...(session.team_mode ? { teamCorrect, teams } : {}),
        ...(isHost
          ? {
              answeredCount: Number(questionStats?.answered) || 0,
              playerCount: standings.playerCount,
            }
          : {}),
      };

      phaseMe = {
        answered: !!myAnswer,
        chosen: myAnswer ? myAnswer.chosen : null,
        correct: myAnswer ? myAnswer.correct : false,
        points: myAnswer ? myAnswer.points : 0,
        totalScore: standings.meTotalScore,
        rank: standings.meRank,
        ...(session.team_mode && !isHost ? { team: meTeam } : {}),
      };
      break;
    }

    case "leaderboard": {
      const standings = standingsFor((await getRoom(db, session, callerId, isHost)).standings, callerId);

      const teamBoard = session.team_mode ? standings.teamBoard : undefined;
      const meTeam = session.team_mode ? standings.meTeam : undefined;

      phaseState = {
        index: session.current_index,
        total: session.total,
        top5: standings.top5,
        playerCount: standings.playerCount,
        ...(session.team_mode ? { teamBoard } : {}),
      };

      phaseMe = {
        totalScore: standings.meTotalScore,
        rank: standings.meRank,
        playerCount: standings.playerCount,
        ...(session.team_mode && !isHost ? { team: meTeam } : {}),
      };
      break;
    }

    case "ended": {
      const standings = standingsFor((await getRoom(db, session, callerId, isHost)).standings, callerId);

      const teamBoard = session.team_mode ? standings.teamBoard : undefined;
      const meTeam = session.team_mode ? standings.meTeam : undefined;
      const teams = session.team_mode ? standings.teams : undefined;
      const podiumPartners = isHost ? await loadPodiumPartners(db, standings.top3.map((p) => p.userId)) : undefined;

      phaseState = {
        index: session.current_index,
        total: session.total,
        top5: standings.top5,
        top3: standings.top3,
        ...(podiumPartners ? { podiumPartners } : {}),
        playerCount: standings.playerCount,
        ...(session.team_mode ? { teamBoard, teams } : {}),
      };

      phaseMe = {
        totalScore: standings.meTotalScore,
        rank: standings.meRank,
        playerCount: standings.playerCount,
        ...(session.team_mode && !isHost ? { team: meTeam } : {}),
      };
      break;
    }

    default:
      break;
  }

  return {
    id: session.id,
    title: session.title,
    ...(isHost ? { pin: session.pin, allow_guests: session.allow_guests } : {}),
    phase: session.phase,
    total: session.total,
    current_index: session.current_index,
    team_mode: session.team_mode,
    restrict_to_course: session.restrict_to_course,
    me: {
      userId: callerId,
      isHost,
      ...phaseMe,
    },
    ...phaseState,
  };
}
