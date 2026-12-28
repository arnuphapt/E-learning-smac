import { test, expect } from "@playwright/test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { adminDb, FX, STATE } from "./fixtures.mjs";

// Live quiz guests (/play, PIN + nickname, no account) on the DEV project: host, signed-in student and two guests play one
// room in real browsers. Every row is under the fx_e2e_ users / course, or a live_guest_rate row of a made-up address
// (x-forwarded-for), and all of it is deleted and counted in afterAll.
// Screenshots and results.json go to LIVE_GUEST_SHOTS (default test-results/guest-quiz).

const DEV_HOST = "nznvvtjvldroynmqhnkf.supabase.co";
const OUT = process.env.LIVE_GUEST_SHOTS || path.resolve("test-results/guest-quiz");
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESKTOP = { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 };
const STUDENT_MARKS = [FX.student.name, FX.student.id, FX.student.email, "e2e.invalid", FX.instructor.id, FX.instructor.name];
const MASK = "ผู้ใช้ในระบบ";

function assertDev() {
  const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "http://unset.invalid").hostname;
  if (host !== DEV_HOST) throw new Error(`live-guest: refusing to run, Supabase host is ${host}, expected ${DEV_HOST}`);
}
function must({ error }, what) {
  if (error) throw new Error(`live-guest: ${what}: ${error.message}`);
}
// Same as lib/live-guest.ts guestIpKey.
const ipKey = (ip) => createHmac("sha256", process.env.NEXTAUTH_SECRET).update(ip).digest("hex");
const fakeIp = () => `2001:db8:${randomBytes(2).toString("hex")}:${randomBytes(2).toString("hex")}::${randomBytes(2).toString("hex")}`;

const quizId = randomUUID();
const tag = randomBytes(3).toString("hex");
const QUIZ_TITLE = `[E2E] Guest Quiz ${tag}`;
const NICK_A = `แขกเอ-${tag}`;
const NICK_B = `แขกบี-${tag}`;
const right = (n) => `คำตอบถูก Q${n}`;
const wrong = (n) => `คำตอบผิด Q${n}`;
const usedIps = [];
const sessions = [];
const results = [];
const timing = [];
const notes = {};
const newIp = () => {
  const ip = fakeIp();
  usedIps.push(ip);
  return ip;
};
let localBefore = null;
const LOCAL_IPS = ["127.0.0.1", "::1", "::ffff:127.0.0.1", "unknown"];

function check(scenario, what, ok, actual) {
  results.push({ scenario, what, ok: !!ok, actual });
  console.log(`[${ok ? "PASS" : "FAIL"}] S${scenario} ${what} :: ${JSON.stringify(actual)}`);
}
// Rate-limit rows of these hashed addresses: 'pin:<key>' and 'seat:<room>:<key>'.
async function rateRows(keys) {
  const out = [];
  for (const k of keys) {
    for (const query of [
      adminDb().from("live_guest_rate").select("key").eq("key", `pin:${k}`),
      adminDb().from("live_guest_rate").select("key").like("key", `seat:%:${k}`),
    ]) {
      const { data, error } = await query;
      must({ error }, "read rate rows");
      out.push(...data.map((r) => r.key));
    }
  }
  return out;
}
function save() {
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `results-${tag}.json`);
  fs.writeFileSync(file, JSON.stringify({ results, timing, notes, ips: usedIps, sessions, quizId }, null, 2));
}
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(OUT, `${name}.png`), ...opts });
const text = (page) => page.evaluate(() => document.body.innerText);
const seen = (page, needles, timeout = 15_000) =>
  page
    .waitForFunction((n) => n.every((s) => document.body.innerText.includes(s)), needles, { polling: 50, timeout })
    .then(() => Date.now())
    .catch(() => null);

async function count(table, apply) {
  const { count: c, error } = await apply(adminDb().from(table).select("*", { count: "exact", head: true }));
  if (error) throw new Error(`live-guest: count ${table}: ${error.message}`);
  return c;
}

function watch(page, baseURL) {
  const log = { ws: [], requests: [], bodies: [], pending: [], unread: [], failed: [], errors: [], httpErrors: [], advances: [] };
  page.on("websocket", (ws) => log.ws.push(ws.url().split("?")[0]));
  page.on("request", (r) => {
    log.requests.push({ url: r.url().split("?")[0], at: Date.now() });
    if (r.method() === "POST" && r.url().endsWith("/advance")) log.advances.push({ action: r.postDataJSON()?.action, at: Date.now() });
  });
  // requestfinished: the body is complete. A read that still hangs (page navigated away) is reported, never awaited forever.
  page.on("requestfinished", (req) => {
    const url = new URL(req.url());
    if (url.origin !== new URL(baseURL).origin) return;
    if (log.routed && url.pathname.startsWith("/api/play/")) return; // already captured by the route
    const at = Date.now();
    log.pending.push(
      (async () => {
        const res = await req.response();
        if (res.status() >= 400) log.httpErrors.push(`${res.status()} ${req.method()} ${url.pathname.replace(/[0-9a-f-]{36}/g, "<id>")}`);
        if (/javascript|css|font|image|model|audio|octet/.test(res.headers()["content-type"] || "")) return;
        if (res.status() >= 300 && res.status() < 400) return;
        let timer;
        const body = await Promise.race([
          res.text(),
          new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("body read timed out")), 5000))),
        ]).finally(() => clearTimeout(timer));
        log.bodies.push({ path: url.pathname, method: req.method(), status: res.status(), body, at });
      })().catch((e) => log.unread.push(`${url.pathname}: ${e.message.split("\n")[0]}`)),
    );
  });
  page.on("requestfailed", (req) => {
    if (req.url().includes("/api/play/")) log.failed.push(`${new URL(req.url()).pathname}: ${req.failure()?.errorText}`);
  });
  page.on("console", (m) => m.type() === "error" && log.errors.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => log.errors.push("pageerror: " + String(e).slice(0, 300)));
  return log;
}

function watchRealtime(page) {
  const frames = [];
  page.on("websocket", (ws) => {
    if (!ws.url().includes("/realtime/")) return;
    ws.on("framereceived", ({ payload }) => {
      let topic, event, body;
      try {
        if (typeof payload === "string") {
          const m = JSON.parse(payload);
          [topic, event, body] = Array.isArray(m) ? [m[2], m[3], m[4]] : [m.topic, m.event, m.payload];
        } else {
          const t = payload.toString("utf8");
          topic = t.includes("live_session") ? "realtime:public:live_session" : "other";
          event = t.includes("players-changed") ? "broadcast players-changed" : "binary";
        }
      } catch {
        return;
      }
      if (!String(topic).includes("live_session")) return;
      frames.push({
        at: Date.now(),
        event,
        status: body?.status,
        message: typeof body?.message === "string" ? body.message.replace(/[0-9a-f-]{36}/g, "<id>").slice(0, 160) : undefined,
        table: body?.data?.table,
        type: body?.data?.type ?? (event === "broadcast" ? body?.event : undefined),
        errors: body?.data?.errors || undefined,
      });
    });
  });
  return frames;
}
const summary = (frames) =>
  frames.reduce((m, f) => {
    const k = [f.event, f.table, f.type, f.status, f.message, f.errors && JSON.stringify(f.errors)].filter(Boolean).join(" | ");
    m[k] = (m[k] || 0) + 1;
    return m;
  }, {});

// Rendered width of the element that holds a player's name (innerText also counts text clipped to nothing).
const nameWidth = (page, name) =>
  page.evaluate((n) => {
    const el = [...document.querySelectorAll("span")].find((e) => e.childElementCount === 0 && e.textContent === n);
    return el ? { shownPx: el.clientWidth, neededPx: el.scrollWidth } : null;
  }, name);

async function open(browser, baseURL, options) {
  const ctx = await browser.newContext(options);
  ctx.setDefaultTimeout(20_000); // a stuck click must not eat the whole test (and leave no time to clean up)
  const page = await ctx.newPage();
  return { ctx, page, log: watch(page, baseURL) };
}
// A guest with its own made-up address, so no real address is ever rate limited or counted.
async function openGuest(browser, baseURL) {
  const g = await open(browser, baseURL, PHONE);
  const ip = newIp();
  g.log.routed = true;
  await g.ctx.route(/\/api\/play\//, async (route) => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    try {
      const response = await route.fetch({ headers: { ...req.headers(), "x-forwarded-for": ip }, maxRedirects: 0 });
      g.log.bodies.push({ path: pathname, method: req.method(), status: response.status(), body: await response.text(), at: Date.now() });
      await route.fulfill({ response });
    } catch (e) {
      g.log.unread.push(`${pathname}: ${e.message.split("\n")[0]}`);
    }
  });
  return g;
}

async function openRoom(host, { access, team = false }) {
  await host.goto("/i/live");
  await host.getByRole("button", { name: "เปิดห้องควิซใหม่" }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("#live-quiz-select").click();
  await host.getByRole("option", { name: QUIZ_TITLE }).click();
  // abort rather than open a room in a real course
  await expect(dialog.locator("#live-course-select")).toContainText(FX.course.code);
  if (team) {
    await dialog.locator("#live-mode-team").click();
    await dialog.locator("#live-team-count").click();
    await host.getByRole("option", { name: "2 ทีม" }).click();
  }
  await dialog.locator(`#live-restrict-${access}`).click();
  await expect(dialog.locator(`#live-restrict-${access}`)).toHaveAttribute("data-state", "checked");
  const optionText = await dialog.locator(`label[for="live-restrict-${access}"]`).innerText();
  await dialog.getByRole("button", { name: "เปิดห้องควิซ (สร้าง PIN)" }).click();
  await host.waitForURL(/\/i\/live\/[0-9a-f-]{36}$/);
  const id = new URL(host.url()).pathname.split("/").pop();
  sessions.push(id);
  await expect(host.getByText("GAME PIN")).toBeVisible();
  await expect.poll(async () => (await text(host)).match(/GAME PIN\s*(\d{6})/)?.[1] ?? "").toMatch(/^\d{6}$/);
  const pin = (await text(host)).match(/GAME PIN\s*(\d{6})/)[1];
  return { id, pin, optionText };
}

async function fillJoin(page, pin, name) {
  await page.locator("#quiz-pin:visible").fill(pin);
  if (name !== undefined) await page.locator("#quiz-display-name:visible").fill(name);
  const t0 = Date.now();
  await page.getByRole("button", { name: "เข้าร่วมควิซ" }).click();
  return t0;
}

const lastState = async (log, id) => {
  await Promise.all(log.pending);
  const b = log.bodies.filter((x) => x.path === `/api/play/${id}/state` && x.status === 200).sort((a, c) => a.at - c.at).pop();
  return b ? JSON.parse(b.body) : null;
};

const keysDeep = (v, out = new Set()) => {
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (!Array.isArray(v)) out.add(k);
      keysDeep(x, out);
    }
  }
  return out;
};

test.describe("live quiz guests", () => {
  test.beforeAll(async () => {
    assertDev();
    const db = adminDb();
    fs.mkdirSync(OUT, { recursive: true });
    localBefore = await rateRows(LOCAL_IPS.map(ipKey));
    must(await db.from("course_instructors").upsert({ course_id: FX.course.id, user_id: FX.instructor.id }), "link instructor");
    must(await db.from("live_quizzes").insert({ id: quizId, owner_id: FX.instructor.id, title: QUIZ_TITLE }), "seed quiz");
    must(
      await db.from("live_quiz_questions").insert(
        [1, 2].map((n) => ({
          quiz_id: quizId,
          no: n,
          text: `E2E Guest Q${n}`,
          choices: [
            { id: "a", text: right(n) },
            { id: "b", text: wrong(n) },
          ],
          answer: "a",
          time_limit_sec: 90,
        })),
      ),
      "seed questions",
    );
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    assertDev();
    const db = adminDb();
    const { data: own, error } = await db.from("live_sessions").select("id").eq("host_id", FX.instructor.id);
    must({ error }, "find rooms");
    const ids = [...new Set([...sessions, ...own.map((r) => r.id)])];
    const none = "00000000-0000-0000-0000-000000000000";
    const inIds = ids.length ? ids : [none];
    const keys = usedIps.map(ipKey);
    const counts = async () => ({
      live_sessions: await count("live_sessions", (q) => q.in("id", inIds)),
      live_players: await count("live_players", (q) => q.in("session_id", inIds)),
      live_answers: await count("live_answers", (q) => q.in("session_id", inIds)),
      live_session_questions: await count("live_session_questions", (q) => q.in("session_id", inIds)),
      live_team_results: await count("live_team_results", (q) => q.in("session_id", inIds)),
      live_teams: await count("live_teams", (q) => q.eq("course_id", FX.course.id)),
      live_team_members: await count("live_team_members", (q) => q.eq("course_id", FX.course.id)),
      live_quizzes: await count("live_quizzes", (q) => q.eq("id", quizId)),
      live_quiz_questions: await count("live_quiz_questions", (q) => q.eq("quiz_id", quizId)),
      live_guest_rate: (await rateRows(keys)).length,
      pets_student: await count("pets", (q) => q.eq("user_id", FX.student.id)),
      pet_wallets_student: await count("pet_wallets", (q) => q.eq("user_id", FX.student.id)),
      pet_point_grants_student: await count("pet_point_grants", (q) => q.eq("user_id", FX.student.id)),
      course_instructors: await count("course_instructors", (q) => q.eq("user_id", FX.instructor.id)),
    });
    notes.countsBeforeCleanup = await counts();

    const mine = await rateRows(keys);
    if (mine.length) must(await db.from("live_guest_rate").delete().in("key", mine), "delete rate rows");
    const newLocal = (await rateRows(LOCAL_IPS.map(ipKey))).filter((k) => !(localBefore || []).includes(k));
    notes.localAddressRateRows = { before: (localBefore || []).length, createdByRun: newLocal.length };
    if (newLocal.length) must(await db.from("live_guest_rate").delete().in("key", newLocal), "delete local rate rows");

    must(await db.from("live_sessions").delete().in("id", inIds), "delete rooms");
    must(await db.from("live_quizzes").delete().eq("id", quizId), "delete quiz");
    must(await db.from("live_team_members").delete().eq("course_id", FX.course.id), "delete team members");
    must(await db.from("live_teams").delete().eq("course_id", FX.course.id), "delete teams");
    must(await db.from("pet_point_grants").delete().eq("user_id", FX.student.id), "delete grants");
    must(await db.from("pets").delete().eq("user_id", FX.student.id), "delete pets");
    must(await db.from("pet_wallets").delete().eq("user_id", FX.student.id), "delete wallet");
    must(await db.from("course_instructors").delete().eq("user_id", FX.instructor.id).eq("course_id", FX.course.id), "unlink instructor");

    notes.countsAfterCleanup = await counts();
    console.log("CLEANUP before:", JSON.stringify(notes.countsBeforeCleanup));
    console.log("CLEANUP after :", JSON.stringify(notes.countsAfterCleanup));
    console.log("CLEANUP local-address rate rows:", JSON.stringify(notes.localAddressRateRows));
    save();
    expect(Object.values(notes.countsAfterCleanup).every((c) => c === 0)).toBe(true);
  });

  test("S1-S9, S11, S13: a full game with host, student and two guests", async ({ browser, baseURL }) => {
    test.setTimeout(480_000);
    const host = await open(browser, baseURL, { storageState: STATE.instructor, ...DESKTOP });
    const student = await open(browser, baseURL, { storageState: STATE.student });
    const noWs = await open(browser, baseURL, { storageState: STATE.student });
    let blockedSockets = 0;
    await noWs.ctx.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
      blockedSockets += 1;
      ws.close();
    });
    const a = await openGuest(browser, baseURL);
    const b = await openGuest(browser, baseURL);
    const all = [host, student, noWs, a, b];
    const hostFrames = watchRealtime(host.page);
    try {
      // ---- 1 ----
      const room = await openRoom(host.page, { access: "guests", team: true });
      const { id, pin } = room;
      check(1, "dialog option chosen", room.optionText.includes("ทุกคนที่มี PIN รวมบุคคลภายนอก"), room.optionText.split("\n")[0]);
      const lobbyText = await text(host.page);
      check(1, "lobby shows the /play address", lobbyText.includes(`${baseURL}/play`), lobbyText.split("\n").filter((l) => /\/play|\/s\/live/.test(l)));
      const { data: row } = await adminDb().from("live_sessions").select("allow_guests, restrict_to_course, team_mode").eq("id", id).single();
      check(1, "room row", row.allow_guests && !row.restrict_to_course, row);

      // ---- 2 ----
      await expect.poll(() => host.log.ws.length).toBeGreaterThan(0);
      await host.page.waitForTimeout(3000); // let the host channel subscribe before anyone joins
      await host.page.evaluate(() => (window.__noReload = true));
      await a.page.goto("/play");
      check(2, "guest A opens /play without signing in", new URL(a.page.url()).pathname === "/play", new URL(a.page.url()).pathname);
      const hostSeesA = seen(host.page, [NICK_A]);
      const tA = await fillJoin(a.page, pin, NICK_A);
      await a.page.waitForURL(`**/play/${id}`);
      const aLobby = await seen(a.page, ["คุณเข้าสู่ห้องแล้ว"]);
      check(2, "guest A lands in the lobby", aLobby, { path: new URL(a.page.url()).pathname.replace(id, "<id>") });
      const hA = await hostSeesA;
      const noReload = await host.page.evaluate(() => window.__noReload === true);
      const since = () => ({
        hostStateRequests: host.log.requests.filter((r) => r.at >= tA && r.url.endsWith(`/api/live/${id}/state`)).length,
        hostRealtimeFrames: summary(hostFrames.filter((f) => f.at >= tA)),
      });
      check(2, "host sees guest A's nickname without a reload", hA && noReload, { msAfterGuestClick: hA && hA - tA, noReload, ...since() });
      notes.hostFramesAtSubscribe = summary(hostFrames.filter((f) => f.at < tA));
      if (!hA) {
        const later = await seen(host.page, [NICK_A], 45_000);
        notes.guestAOnHost = { eventuallyMsAfterClick: later && later - tA, ...since() };
        if (!later) {
          await host.page.reload();
          notes.guestAOnHost.visibleAfterReload = !!(await seen(host.page, [NICK_A]));
        }
        console.log("DIAG guest A on host ::", JSON.stringify(notes.guestAOnHost));
      }
      console.log("DIAG host frames at subscribe ::", JSON.stringify(notes.hostFramesAtSubscribe));

      await student.page.goto("/s/live");
      const snapshots = [];
      for (let i = 0; i < 60; i++) {
        const snap = JSON.stringify(
          await student.page.evaluate(() => [...document.querySelectorAll("#quiz-display-name")].map((e) => ({ value: e.value, visible: e.getClientRects().length > 0 }))),
        );
        if (snapshots.at(-1)?.snap !== snap) snapshots.push({ ms: i * 100, snap });
        await student.page.waitForTimeout(100);
      }
      notes.studentNameInputs = snapshots;
      console.log("DIAG /s/live name inputs over 6 s ::", JSON.stringify(snapshots));
      await expect(student.page.locator("#quiz-display-name:visible")).toHaveValue(FX.student.name);
      const tS = await fillJoin(student.page, pin);
      await student.page.waitForURL(new RegExp(`/s/live/${id}`));
      check(2, "student joins through /s/live under the account name", await seen(student.page, ["คุณเข้าสู่ห้องแล้ว"]), FX.student.name);
      const hS = await seen(host.page, [FX.student.name]);
      check(2, "host sees the student", hS, { msAfterStudentClick: hS && hS - tS });
      await noWs.page.goto(`/s/live/${id}`);
      await seen(noWs.page, ["คุณเข้าสู่ห้องแล้ว"]);

      const hostSeesB = seen(host.page, [NICK_B]);
      await b.page.goto("/play");
      const tB = await fillJoin(b.page, pin, NICK_B);
      await b.page.waitForURL(`**/play/${id}`);
      await seen(b.page, ["คุณเข้าสู่ห้องแล้ว"]);
      const hB = await hostSeesB;
      check(2, "host sees guest B without a reload", hB, { msAfterGuestClick: hB && hB - tB });
      if (!hB) await host.page.reload();
      await expect(host.page.getByRole("button", { name: /^เริ่มเกม \(3\)/ })).toBeEnabled();
      const hidden = await Promise.all(all.map((p) => p.page.evaluate(() => document.hidden)));
      check(3, "no page is hidden (polling is not paused)", hidden.every((h) => !h), hidden);
      const cookie = (await a.ctx.cookies(`${baseURL}/api/play/x`)).find((c) => c.name === "live_guest");
      check(2, "guest cookie accepted by the browser over http://127.0.0.1", !!cookie, cookie && { secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, path: cookie.path });
      for (const name of [NICK_A, FX.student.name, NICK_B]) {
        const w = await nameWidth(host.page, name);
        check(2, `host can read "${name.startsWith("แขก") ? "guest" : "student"}" name in the team lobby`, w && w.shownPx > 20, w);
      }
      await shot(host.page, "1-host-lobby");
      await shot(a.page, "2-guest-lobby-phone", { fullPage: true });

      // ---- 3: phase changes, timed from the host's click (reveal: from the host's automatic advance request) ----
      const players = { guestA: a.page, guestB: b.page, student: student.page, studentNoWs: noWs.page };
      async function phase(label, hostNeedles, needles, act) {
        for (const [name, page] of Object.entries(players)) {
          const t = await text(page);
          if (needles.every((n) => t.includes(n))) check(3, `${label}: marker already on ${name} before the change (test error)`, false, needles);
        }
        const waits = Object.entries(players).map(async ([name, page]) => [name, await seen(page, needles, 40_000)]);
        const hostWait = seen(host.page, hostNeedles, 40_000);
        const t0 = await act();
        const row = { change: label, host: null };
        const h = await hostWait;
        row.host = h && h - t0;
        for (const [name, at] of await Promise.all(waits)) row[name] = at && at - t0;
        timing.push(row);
        console.log("TIMING", JSON.stringify(row));
        return row;
      }
      const click = (locator) => async () => {
        await expect(locator).toBeEnabled();
        const t0 = Date.now();
        await locator.click();
        return t0;
      };
      async function answer(playerPage, choice) {
        const res = playerPage.waitForResponse((r) => r.url().endsWith("/answer") && r.request().method() === "POST");
        await playerPage.getByRole("button", { name: new RegExp(choice) }).click();
        return (await res).status();
      }
      const answerAll = (n) => async () => {
        const before = host.log.advances.length;
        const statuses = {
          guestA: await answer(a.page, right(n)),
          student: await answer(student.page, right(n)),
          guestB: await answer(b.page, wrong(n)),
        };
        check(3, `Q${n} answers accepted`, Object.values(statuses).every((s) => s === 200), statuses);
        const revealSent = () => host.log.advances.slice(before).find((x) => x.action === "reveal");
        const auto = await expect
          .poll(() => !!revealSent(), { timeout: 20_000 })
          .toBe(true)
          .then(() => true, () => false);
        check(3, `Q${n} host reveals by itself once all three answered`, auto, { auto, hostText: (await text(host.page)).match(/ตอบแล้ว \d+ \/ \d+ คน/)?.[0] ?? null });
        if (!auto) {
          await host.page.reload();
          await expect.poll(() => !!revealSent(), { timeout: 20_000 }).toBe(true);
        }
        return revealSent().at;
      };
      const nameChecks = async (label) => {
        for (const [who, g, other] of [["guest A", a, NICK_B], ["guest B", b, NICK_A]]) {
          const t = await text(g.page);
          check(4, `${label}: ${who} screen shows "${MASK}"`, t.includes(MASK), t.split("\n").filter((l) => l.includes(MASK)));
          check(4, `${label}: ${who} screen has no student/instructor identity`, !STUDENT_MARKS.some((m) => t.includes(m)), STUDENT_MARKS.filter((m) => t.includes(m)));
          check(4, `${label}: ${who} sees the other guest's nickname`, t.includes(other), other);
        }
        check(4, `${label}: host still sees the student's real name`, (await text(host.page)).includes(FX.student.name), FX.student.name);
      };

      await phase("lobby -> question 1", ["ข้อที่ 1 จาก 2", "ตอบแล้ว"], ["เหลือเวลา", "ข้อที่ 1 จาก 2"], click(host.page.getByRole("button", { name: /^เริ่มเกม/ })));
      await shot(a.page, "3-guest-question-phone");
      await phase("question 1 -> reveal", ["เฉลยข้อที่ 1 จาก 2"], ["เฉลยแล้ว", "ข้อที่ 1 จาก 2"], answerAll(1));
      notes.guestRevealText = (await text(a.page)).split("\n").filter((l) => /แต้ม|คะแนน/.test(l));
      // Wording on the reveal screen: guests have no wallet, so คะแนน; students keep แต้ม (match the result banner itself,
      // not the companion card, which also says แต้ม).
      for (const [who, g, banner] of [
        ["guest A (right answer)", a, /ถูกต้อง \+[\d,]+ คะแนน/],
        ["guest B (wrong answer)", b, /ไม่เสียคะแนน/],
        ["student (right answer)", student, /ถูกต้อง \+[\d,]+ แต้ม/],
      ]) {
        const t = await text(g.page);
        const lines = t.split("\n").filter((l) => /แต้ม|คะแนน/.test(l));
        check(8, `reveal wording: ${who}`, banner.test(t) && (who.startsWith("student") || !t.includes("แต้ม")), lines);
      }
      await phase("reveal 1 -> leaderboard", ["จบข้อที่ 1 จาก 2"], ["ตารางคะแนน (ข้อ 1/2)"], click(host.page.getByRole("button", { name: /ถัดไป/ })));
      await nameChecks("leaderboard 1");
      await shot(a.page, "4-guest-leaderboard-phone", { fullPage: true });

      // ---- 7 ----
      const players3 = () => count("live_players", (q) => q.eq("session_id", id));
      const before = await lastState(a.log, id);
      await a.page.reload();
      await seen(a.page, ["ตารางคะแนน (ข้อ 1/2)"]);
      const afterReload = await lastState(a.log, id);
      const same = (x) => x?.me?.userId === before.me.userId && x?.me?.totalScore === before.me.totalScore;
      check(7, "after reload: same player, same score", same(afterReload) && before.me.totalScore > 0, {
        samePlayer: afterReload?.me?.userId === before.me.userId,
        scoreBefore: before.me.totalScore,
        scoreAfter: afterReload?.me?.totalScore,
      });
      const n0 = await players3();
      await a.page.goto("/play");
      await fillJoin(a.page, pin, NICK_A);
      await a.page.waitForURL(`**/play/${id}`);
      await seen(a.page, ["ตารางคะแนน (ข้อ 1/2)"]);
      const rejoined = await lastState(a.log, id);
      const n1 = await players3();
      check(7, "joining again with the same PIN creates no second player", n0 === 3 && n1 === 3 && same(rejoined), {
        playersBefore: n0,
        playersAfter: n1,
        samePlayer: rejoined?.me?.userId === before.me.userId,
        score: rejoined?.me?.totalScore,
      });

      await phase("leaderboard -> question 2", ["ข้อที่ 2 จาก 2", "ตอบแล้ว"], ["เหลือเวลา", "ข้อที่ 2 จาก 2"], click(host.page.getByRole("button", { name: /ข้อถัดไป/ })));
      await phase("question 2 -> reveal", ["เฉลยข้อที่ 2 จาก 2"], ["เฉลยแล้ว", "ข้อที่ 2 จาก 2"], answerAll(2));
      await phase("reveal 2 -> leaderboard", ["จบข้อที่ 2 จาก 2"], ["ตารางคะแนน (ข้อ 2/2)"], click(host.page.getByRole("button", { name: /ถัดไป/ })));
      await nameChecks("leaderboard 2");
      await phase("leaderboard -> ended", ["ดูรายงานผลคะแนน"], ["อันดับสุดท้าย"], click(host.page.getByRole("button", { name: /ดูผลรวม/ })));

      const worst = (k) => Math.max(...timing.map((r) => (r[k] == null ? Infinity : r[k])));
      for (const g of ["guestA", "guestB"]) check(3, `${g} follows within 3000 ms`, worst(g) <= 3000, { worstMs: worst(g), allMs: timing.map((r) => r[g]) });

      // ---- 13 ----
      const polls = noWs.log.requests.filter((r) => r.url.endsWith(`/api/live/${id}/state`)).length;
      check(13, "with Realtime blocked the student screen follows within 6000 ms", blockedSockets > 0 && worst("studentNoWs") <= 6000, {
        worstMs: worst("studentNoWs"),
        allMs: timing.map((r) => r.studentNoWs),
        blockedSocketAttempts: blockedSockets,
        stateRequests: polls,
      });

      // ---- 8 ----
      await seen(student.page, ["แต้มเข้ากระเป๋า"]);
      for (const [who, g] of [["guest A", a], ["guest B", b]]) {
        const t = await text(g.page);
        const hits = ["ไข่", "กระเป๋า", "แต้ม"].filter((w) => t.includes(w));
        check(8, `${who} end screen has no egg / points wording`, t.includes("อันดับสุดท้าย") && hits.length === 0, { endScreen: t.includes("อันดับสุดท้าย"), hits });
        const pets = g.log.requests.filter((r) => r.url.includes("/api/pets"));
        check(8, `${who} never calls /api/pets`, pets.length === 0, pets.length);
        check(4, `final screen: ${who} has no student/instructor identity`, !STUDENT_MARKS.some((m) => t.includes(m)), STUDENT_MARKS.filter((m) => t.includes(m)));
        notes[`endScreen ${who}`] = t.split("\n").filter(Boolean);
        const end = await lastState(g.log, id);
        const studentRows = (end.top3 || []).filter((r) => r.name === MASK);
        check(4, `final podium data: ${who} gets the student as "${MASK}"`, studentRows.length === 1 && /^player-\d+$/.test(studentRows[0].userId), end.top3?.map((r) => ({ userId: r.userId.startsWith("guest:") ? "guest:<own>" : r.userId, name: r.name, score: r.score })));
      }
      await shot(a.page, "5-guest-end-phone", { fullPage: true });
      check(8, "student end screen shows the wallet gain (control)", (await text(student.page)).includes("แต้มเข้ากระเป๋า"), true);
      const { data: playerRows } = await adminDb().from("live_players").select("user_id, team_id").eq("session_id", id);
      const guestIds = playerRows.map((r) => r.user_id).filter((u) => u.startsWith("guest:"));
      const rowsFor = async (ids) => ({
        pet_wallets: await count("pet_wallets", (q) => q.in("user_id", ids)),
        pets: await count("pets", (q) => q.in("user_id", ids)),
        pet_point_grants: await count("pet_point_grants", (q) => q.in("user_id", ids)),
        live_team_members: await count("live_team_members", (q) => q.in("user_id", ids)),
      });
      const guestRows = await rowsFor(guestIds);
      check(8, "DB: guests have no wallet / pet / grant / roster row", guestIds.length === 2 && Object.values(guestRows).every((c) => c === 0), { guests: guestIds.length, guestsWithTeam: playerRows.filter((r) => r.user_id.startsWith("guest:") && r.team_id).length, ...guestRows });
      const grants = await count("pet_point_grants", (q) => q.eq("user_id", FX.student.id).eq("session_id", id));
      const studentRows = await rowsFor([FX.student.id]);
      check(8, "DB: the student did get a grant (control)", grants === 1, { grantsForThisRoom: grants, ...studentRows });

      // ---- 9 ----
      await host.page.getByRole("link", { name: "ดูรายงานผลคะแนน" }).click();
      await host.page.waitForURL(`**/i/live/${id}/results`);
      const rowOf = (name) => host.page.getByRole("row").filter({ hasText: name });
      await expect(rowOf(NICK_A)).toBeVisible();
      for (const nick of [NICK_A, NICK_B]) {
        const t = (await rowOf(nick).innerText()).replace(/\s+/g, " ");
        check(9, "guest row carries the badge", t.includes("บุคคลภายนอก"), t);
      }
      const sRow = (await rowOf(FX.student.name).innerText()).replace(/\s+/g, " ");
      check(9, "student row has no badge", !sRow.includes("บุคคลภายนอก"), sRow);
      check(4, "host results show the student's real name", sRow.includes(FX.student.name), sRow);
      await shot(host.page, "6-host-results", { fullPage: true });

      // ---- 4 / 5 / 6: everything the guests ever received ----
      for (const g of all) await Promise.all(g.log.pending);
      for (const [who, g] of [["guest A", a], ["guest B", b]]) {
        const api = g.log.bodies.filter((x) => x.path.startsWith("/api/play/"));
        const leaks = g.log.bodies.flatMap((x) => STUDENT_MARKS.filter((m) => x.body.includes(m)).map((m) => `${x.path}: ${m}`));
        const unreadApi = g.log.unread.filter((u) => u.startsWith("/api/play/"));
        check(4, `${who}: no student/instructor name, email or id in any response body`, api.length > 0 && leaks.length === 0 && unreadApi.length === 0, {
          apiPlayBodies: api.length,
          allSameOriginBodies: g.log.bodies.length,
          leaks: [...new Set(leaks)],
          unreadApiPlayBodies: unreadApi,
          failedApiPlayRequests: g.log.failed,
          otherUnread: g.log.unread.length - unreadApi.length,
        });
        const states = api.filter((x) => x.path.endsWith("/state") && x.status === 200).map((x) => JSON.parse(x.body));
        const q = states.filter((s) => s.phase === "question");
        const bad = q.flatMap((s) => [...keysDeep(s)].filter((k) => /^(answer|correct|distribution|teamCorrect|points|explanation)$/i.test(k)));
        const choiceKeys = [...new Set(q.flatMap((s) => (s.question?.choices || []).flatMap((c) => Object.keys(c))))];
        check(5, `${who}: no answer key while phase is "question"`, q.length > 0 && bad.length === 0 && choiceKeys.every((k) => k === "id" || k === "text"), {
          questionBodies: q.length,
          forbiddenKeys: [...new Set(bad)],
          choiceKeys,
          questionKeys: q[0] && Object.keys(q[0].question || {}),
        });
        const supabaseReqs = g.log.requests.filter((r) => r.url.includes("supabase"));
        check(6, `${who}: no WebSocket at all`, g.log.ws.length === 0, { webSockets: g.log.ws, supabaseRequests: supabaseReqs.length });
      }
      const realtime = (g) => g.log.ws.filter((u) => u.includes("supabase.co/realtime")).length;
      check(6, "host opens a Realtime WebSocket (control)", realtime(host) > 0, realtime(host));
      check(6, "student opens a Realtime WebSocket (control)", realtime(student) > 0, realtime(student));

      // ---- 11 ----
      const room2 = await openRoom(host.page, { access: "guests" });
      for (const route of ["/s/live", "/i/live", `/s/live/${id}`]) {
        await a.page.goto(route);
        const u = new URL(a.page.url());
        check(11, `guest opening ${route.replace(id, "<id>")} is redirected`, u.pathname === "/login", { landedOn: u.pathname, callbackUrl: u.searchParams.get("callbackUrl")?.replace(id, "<id>") });
      }
      const status = (url) => a.page.evaluate((u) => fetch(u, { cache: "no-store" }).then((r) => r.status), url);
      const s1 = await status(`/api/live/${id}/state`);
      check(11, "guest GET /api/live/<id>/state", s1 === 401, s1);
      const own = await status(`/api/play/${id}/state`);
      const other = await status(`/api/play/${room2.id}/state`);
      check(11, "room 1 cookie does not open room 2", own === 200 && other === 401, { room1: own, room2: other });
    } finally {
      notes.consoleErrors = { host: host.log.errors, student: student.log.errors, studentNoWs: noWs.log.errors, guestA: a.log.errors, guestB: b.log.errors };
      notes.hostRealtimeWholeGame = summary(hostFrames);
      notes.httpErrors = Object.fromEntries(
        Object.entries({ host, student, guestA: a, guestB: b }).map(([k, p]) => [k, p.log.httpErrors.reduce((m, e) => ({ ...m, [e]: (m[e] || 0) + 1 }), {})]),
      );
      console.log("NOTE httpErrors ::", JSON.stringify(notes.httpErrors));
      for (const k of ["hostRealtimeWholeGame", "consoleErrors", "guestRevealText", "endScreen guest A"]) console.log("NOTE", k, "::", JSON.stringify(notes[k]));
      save();
      for (const p of all) await p.ctx.close();
    }
    expect(results.filter((r) => !r.ok).map((r) => `S${r.scenario} ${r.what}`)).toEqual([]);
  });

  test("S10: a room without guests, and a wrong PIN", async ({ browser, baseURL }) => {
    test.setTimeout(150_000);
    const from = results.length;
    const host = await open(browser, baseURL, { storageState: STATE.instructor, ...DESKTOP });
    const g = await openGuest(browser, baseURL);
    try {
      const room = await openRoom(host.page, { access: "any" });
      const join = async (pin) => {
        await g.page.goto("/play");
        const res = g.page.waitForResponse((r) => r.url().endsWith("/api/play/join"));
        await fillJoin(g.page, pin, `แขกซี-${tag}`);
        const status = (await res).status();
        const alert = g.page.locator('[data-slot="alert"], [role="alert"]').filter({ hasText: /./ }).first();
        await expect(alert).toBeVisible();
        return { status, message: (await alert.innerText()).trim(), path: new URL(g.page.url()).pathname };
      };
      const closed = await join(room.pin);
      check(10, "room without guests refuses with the sign-in message", closed.status === 403 && closed.message.includes("กรุณาเข้าสู่ระบบ") && closed.path === "/play", closed);
      const n = await count("live_players", (q) => q.eq("session_id", room.id));
      check(10, "no player row was created", n === 0, n);
      let wrongPin;
      do wrongPin = String(100000 + Math.floor(Math.random() * 900000));
      while ((await count("live_sessions", (q) => q.eq("pin", wrongPin))) > 0);
      const missing = await join(wrongPin);
      check(10, 'a wrong PIN says "ไม่พบห้อง"', missing.status === 404 && missing.message === "ไม่พบห้อง", missing);
    } finally {
      save();
      await host.ctx.close();
      await g.ctx.close();
    }
    expect(results.slice(from).filter((r) => !r.ok).map((r) => `S${r.scenario} ${r.what}`)).toEqual([]);
  });

  test("S12: 60 wrong PINs per address, then 429", async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    const from = results.length;
    const host = await open(browser, baseURL, { storageState: STATE.instructor, ...DESKTOP });
    try {
      const room = await openRoom(host.page, { access: "guests" });
      let wrongPin;
      do wrongPin = String(100000 + Math.floor(Math.random() * 900000));
      while ((await count("live_sessions", (q) => q.eq("pin", wrongPin))) > 0);
      const post = async (ip, pin) => {
        const res = await fetch(`${baseURL}/api/play/join`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": ip },
          body: JSON.stringify({ pin, name: `จำกัด-${tag}` }),
        });
        return { status: res.status, error: (await res.json()).error };
      };
      const one = newIp();
      const two = newIp();
      const first = [];
      for (let i = 0; i < 60; i++) first.push((await post(one, wrongPin)).status);
      check(12, "60 wrong PINs give 404", first.every((s) => s === 404), first.reduce((m, s) => ({ ...m, [s]: (m[s] || 0) + 1 }), {}));
      const next = await post(one, wrongPin);
      check(12, "the 61st gives 429", next.status === 429, next);
      const other = await post(two, wrongPin);
      check(12, "a second address still gets 404 for a wrong PIN", other.status === 404, other);
      const joined = await post(two, room.pin);
      check(12, "a second address can still join with the right PIN", joined.status === 200, { status: joined.status });
      const blocked = await post(one, room.pin);
      notes.blockedAddressRightPin = blocked;
      console.log("INFO blocked address with the right PIN ::", JSON.stringify(blocked));
      const { data, error } = await adminDb().from("live_guest_rate").select("hits").eq("key", `pin:${ipKey(one)}`);
      must({ error }, "read own rate row");
      check(12, "the counter row is the one computed like guestIpKey", data[0]?.hits === 60, data);
    } finally {
      save();
      await host.ctx.close();
    }
    expect(results.slice(from).filter((r) => !r.ok).map((r) => `S${r.scenario} ${r.what}`)).toEqual([]);
  });

  // Diagnostic for scenario 2 (joins go through the API: a guest page sends nothing on Realtime either way).
  test("S2 probe: the host list updates for guest joins", async ({ browser, baseURL }) => {
    test.setTimeout(300_000);
    const from = results.length;
    const host = await open(browser, baseURL, { storageState: STATE.instructor, ...DESKTOP });
    const frames = watchRealtime(host.page);
    const out = [];
    try {
      for (const when of ["right after SUBSCRIBED", "after 'Subscribed to PostgreSQL'"]) {
        for (let i = 0; i < 4; i++) {
          const start = Date.now();
          const room = await openRoom(host.page, { access: "guests" });
          const frame = (event) => frames.find((f) => f.at >= start && f.event === event && f.status === "ok");
          const wanted = when === "right after SUBSCRIBED" ? "phx_reply" : "system";
          await expect.poll(() => !!frame(wanted), { intervals: [20], timeout: 20_000 }).toBe(true);
          if (wanted === "system") await host.page.waitForTimeout(1000);
          const name = `โพรบ-${tag}-${out.length}`;
          const appears = seen(host.page, [name], 15_000);
          const t0 = Date.now();
          const res = await fetch(`${baseURL}/api/play/join`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-forwarded-for": newIp() },
            body: JSON.stringify({ pin: room.pin, name }),
          });
          const at = await appears;
          if (out.length === 0) {
            const w = await nameWidth(host.page, name);
            check(2, "host can read the guest name in the solo lobby", w && w.shownPx > 20, w);
            await shot(host.page, "1b-host-lobby-solo");
          }
          await expect.poll(() => !!frame("system"), { timeout: 20_000 }).toBe(true);
          out.push({
            join: when,
            status: res.status,
            hostShowsAfterMs: at && at - t0,
            joinedMsBeforePostgresReady: frame("system").at - t0,
            postgresReadyMsAfterSubscribed: frame("system").at - frame("phx_reply").at,
          });
          console.log("PROBE", JSON.stringify(out.at(-1)));
        }
      }
    } finally {
      notes.probe = out;
      save();
      await host.ctx.close();
    }
    for (const when of new Set(out.map((o) => o.join))) {
      const rows = out.filter((o) => o.join === when);
      check(2, `probe: host shows the guest when joining ${when}`, rows.every((o) => o.hostShowsAfterMs != null), `${rows.filter((o) => o.hostShowsAfterMs != null).length}/${rows.length}`);
    }
    expect(results.slice(from).filter((r) => !r.ok).map((r) => `S${r.scenario} ${r.what}`)).toEqual([]);
  });
});
