// Live quiz state under a whole room refetching at once: room-wide work is shared, the caller's part never is, and the
// shared standings follow the live_standings SQL. The database is a fake that counts one call per awaited query.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) return next(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return next(specifier === "next/server" ? "next/server.js" : specifier, context);
  },
});
const { loadLiveState } = await import("../lib/live-state.ts");
const { liveCache } = await import("../lib/live-cache.ts");

let rooms = 0;

/** `players`: [id, joinedAt, teamId, score, correct, elapsedMs]; `answers`: [userId, chosen, points] on question 1. */
function fakeRoom({ phase, teamMode = false, players, teams = [], answers = [] }) {
  const id = `room-${++rooms}`;
  const session = {
    id, title: "t", pin: "123456", phase, total: 3, current_index: 1, team_mode: teamMode,
    restrict_to_course: false, allow_guests: true, host_id: "host", course_id: "c1",
    question_started_at: null, question_deadline_at: null,
  };
  const tables = {
    live_sessions: [session],
    live_players: [],
    live_teams: teams.map(([tid, name, colorNo]) => ({ id: tid, name, color_no: colorNo, course_id: "c1" })),
    live_session_questions: [
      { session_id: id, idx: 1, text: "q", choices: [{ id: "a" }, { id: "b" }], time_limit_sec: 20, answer: "b" },
    ],
    live_answers: answers.map(([user_id, chosen, points]) => ({
      session_id: id, question_idx: 1, user_id, chosen, points, correct: chosen === "b",
    })),
  };
  const totals = [];
  const join = ([user_id, joined_at, team_id, score, correct, elapsed]) => {
    tables.live_players.push({ session_id: id, user_id, display_name: `name-${user_id}`, joined_at, team_id });
    totals.push({ user_id, score, correct, total_elapsed_ms: elapsed });
  };
  players.forEach(join);

  const calls = [];
  const failures = new Set();
  const query = (name, source) => {
    const filters = [];
    const orders = [];
    let single = false;
    let head = false;
    const run = () => {
      calls.push(name);
      if (failures.delete(name)) return { data: null, error: new Error(`${name} failed`) };
      const rows = source().filter((r) => filters.every((f) => f(r)));
      rows.sort((a, b) => {
        for (const c of orders) if (a[c] !== b[c]) return a[c] < b[c] ? -1 : 1;
        return 0;
      });
      if (head) return { count: rows.length, error: null };
      return { data: single ? (rows[0] ?? null) : rows, error: null };
    };
    const q = {
      select: (_columns, options) => ((head = !!options?.head), q),
      eq: (c, v) => (filters.push((r) => r[c] === v), q),
      lte: (c, v) => (filters.push((r) => r[c] <= v), q),
      order: (c) => (orders.push(c), q),
      range: () => q,
      maybeSingle: () => ((single = true), q),
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    };
    return q;
  };
  const db = {
    from: (table) => query(table, () => [...tables[table]]),
    rpc: (fn) =>
      query(fn, () =>
        fn === "live_session_rankings"
          ? [...totals]
          : [{ idx: 1, answered: answers.length, choice_counts: { b: 1 }, team_stats: null }]
      ),
  };
  return {
    session, calls, failures, join,
    state: (caller) => loadLiveState(db, id, caller),
    count: (name) => calls.filter((c) => c === name).length,
    take: () => calls.splice(0).length,
  };
}

const at = (n) => `2026-01-01T00:00:0${n}.000000+00:00`;

test("standings: score, then correct, then time; full ties share a rank in joined_at, user_id order", async () => {
  const room = fakeRoom({
    phase: "leaderboard",
    players: [
      ["none", at(0), null, 0, 0, 60000], // answered nothing
      ["slow", at(1), null, 10, 2, 9000],
      ["tie-b", at(3), null, 10, 2, 5000],
      ["tie-a", at(3), null, 10, 2, 5000],
      ["tie-early", at(2), null, 10, 2, 5000],
      ["fewer", at(0), null, 10, 1, 1000],
      ["best", at(5), null, 20, 2, 30000],
    ],
  });
  const state = await room.state("none");
  assert.deepEqual(
    state.top5.map((r) => [r.userId, r.rank]),
    [["best", 1], ["tie-early", 2], ["tie-a", 2], ["tie-b", 2], ["slow", 5]]
  );
  assert.deepEqual(state.top5[0], { userId: "best", name: "name-best", score: 20, rank: 1 });
  assert.equal(state.playerCount, 7);
  assert.deepEqual(state.me, { userId: "none", isHost: false, totalScore: 0, rank: 7, playerCount: 7 });
  assert.equal("teamBoard" in state, false); // team mode off
});

test("standings: team score is the rounded member average, teams without members score 0", async () => {
  const room = fakeRoom({
    phase: "ended",
    teamMode: true,
    teams: [["t2", "blue", 2], ["t1", "red", 1], ["t3", "none", 3]],
    players: [["u1", at(1), "t1", 3, 1, 1], ["u2", at(2), "t1", 4, 1, 1], ["u3", at(3), "t2", 9, 1, 1]],
  });
  const state = await room.state("u1");
  assert.deepEqual(state.teamBoard, [
    { id: "t2", name: "blue", colorNo: 2, score: 9, members: 1, rank: 1 },
    { id: "t1", name: "red", colorNo: 1, score: 4, members: 2, rank: 2 },
    { id: "t3", name: "none", colorNo: 3, score: 0, members: 0, rank: 3 },
  ]);
  assert.deepEqual(state.teams.map((t) => t.id), ["t1", "t2", "t3"]);
  assert.deepEqual(state.me.team, { id: "t1", name: "red", colorNo: 1, rank: 2 });
  assert.deepEqual(state.top3.map((r) => r.userId), ["u3", "u2", "u1"]);
});

test("concurrent callers share one room load and each gets their own answer and score", async () => {
  const ids = Array.from({ length: 30 }, (_, i) => `u${i}`);
  const room = fakeRoom({
    phase: "reveal",
    players: ids.map((id, i) => [id, at(1), null, i, 0, 0]),
    answers: [["u0", "a", 0], ["u1", "b", 7]],
  });
  const states = await Promise.all(ids.map((id) => room.state(id)));
  for (const name of ["live_session_rankings", "live_question_stats", "live_answers", "live_session_questions"]) {
    assert.equal(room.count(name), 1, name);
  }
  assert.equal(room.count("live_sessions"), 30); // never shared
  assert.deepEqual(states[0].me, {
    userId: "u0", isHost: false, answered: true, chosen: "a", correct: false, points: 0, totalScore: 0, rank: 30,
  });
  assert.deepEqual(states[1].me, {
    userId: "u1", isHost: false, answered: true, chosen: "b", correct: true, points: 7, totalScore: 1, rank: 29,
  });
  assert.equal(states[2].me.answered, false);
});

test("question phase: the answer is not sent, own answer and earlier points come from one query", async () => {
  const room = fakeRoom({ phase: "question", players: [["u1", at(1), null, 0, 0, 0], ["u2", at(2), null, 0, 0, 0]] });
  const [one, two] = await Promise.all([room.state("u1"), room.state("u2")]);
  assert.equal(room.count("live_session_questions"), 1);
  assert.equal(room.count("live_answers"), 2);
  assert.deepEqual(one.question, { text: "q", choices: [{ id: "a" }, { id: "b" }], time_limit_sec: 20 });
  assert.equal(two.me.answered, false);
  assert.equal(two.me.totalScore, 0);
});

test("a new phase is seen at once, a late joiner reloads the room, an outsider is refused and not remembered", async () => {
  const room = fakeRoom({ phase: "reveal", players: [["u1", at(1), null, 5, 1, 1]] });
  assert.equal((await room.state("u1")).phase, "reveal");
  assert.equal(await room.state("u2"), null);
  room.join(["u2", at(2), null, 0, 0, 0]);
  const late = await room.state("u2");
  assert.equal(late.me.rank, 2);
  assert.equal(room.count("live_session_rankings"), 2);
  room.session.phase = "leaderboard";
  assert.equal((await room.state("u1")).phase, "leaderboard");
});

test("a failed load is not cached", async () => {
  const room = fakeRoom({ phase: "leaderboard", players: [["u1", at(1), null, 5, 1, 1]] });
  room.failures.add("live_session_rankings");
  await assert.rejects(room.state("u1"), /live_session_rankings failed/);
  assert.equal((await room.state("u1")).me.totalScore, 5);
});

test("lobby: players share a load for one second, the host always reads fresh", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const room = fakeRoom({
    phase: "lobby", teamMode: true, teams: [["t1", "red", 1]], players: [["u1", at(1), "t1", 0, 0, 0]],
  });
  const state = await room.state("u1");
  assert.equal(state.players, 1);
  assert.deepEqual(state.me.team, { id: "t1", name: "red", colorNo: 1 });
  await room.state("u1");
  assert.equal(room.count("live_teams"), 1);
  t.mock.timers.tick(1000);
  await room.state("u1");
  assert.equal(room.count("live_teams"), 2);
  await room.state("host");
  const host = await room.state("host");
  assert.equal(room.count("live_teams"), 4);
  assert.deepEqual(host.teams[0].players, [{ userId: "u1", name: "name-u1" }]);
});

test("cache: the oldest entry goes first when full, empty answers are not kept", async () => {
  const cache = liveCache(60000, 2);
  let loads = 0;
  const load = (value) => async () => (loads++, value);
  await cache.get("a", load(1));
  await cache.get("b", load(2));
  await cache.get("c", load(3));
  await cache.get("a", load(1));
  assert.equal(loads, 4);
  await cache.get("no", load(false));
  await cache.get("no", load(false));
  assert.equal(loads, 6);
});

test("supabase calls per state request (excluding the users lookup of signed-in callers)", async () => {
  const report = [];
  for (const teamMode of [false, true]) {
    const room = fakeRoom({
      phase: "lobby", teamMode, teams: [["t1", "red", 1]],
      players: [["u1", at(1), "t1", 0, 0, 0], ["u2", at(2), "t1", 0, 0, 0]],
    });
    for (const phase of ["lobby", "question", "reveal", "leaderboard", "ended"]) {
      room.session.phase = phase;
      room.take();
      await room.state("u1");
      const first = room.take();
      await room.state("u2"); // a fresh player: their membership check is already cached from this phase on
      const second = room.take();
      await room.state("u2");
      report.push({ teamMode, phase, firstCaller: first, nextCallerFirstSeen: second, cached: room.take() });
    }
  }
  console.table(report);
});
