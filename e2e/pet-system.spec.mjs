import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { adminDb, FX, STATE } from "./fixtures.mjs";

// Egg loop on the dev DB (e2e/fixtures.mjs: .env.local points at the dev project, rows limited to the fx_e2e_ users):
// first join -> lobby egg -> room ends -> wallet +N -> hatch (3 taps) -> partner -> switch partner -> buy egg blocked while pending.
// Shortcut: the second pet is seeded through the service role (playing a second hatch would only repeat the first one).

function must({ error }, what) {
  if (error) throw new Error(`e2e pet-system: ${what}: ${error.message}`);
}

test.describe("pet system E2E", () => {
  const quizId = randomUUID();
  let sessionId = null;

  test.beforeAll(async () => {
    const db = adminDb();
    must(await db.from("pets").delete().eq("user_id", FX.student.id), "clear pets");
    must(await db.from("pet_wallets").delete().eq("user_id", FX.student.id), "clear wallet");
    must(await db.from("pet_point_grants").delete().eq("user_id", FX.student.id), "clear grants");
    must(await db.from("live_quizzes").insert({ id: quizId, owner_id: FX.instructor.id, title: "[E2E] Pet Quiz" }), "seed quiz");
    must(
      await db.from("live_quiz_questions").insert({
        quiz_id: quizId,
        no: 1,
        text: "E2E Pet Q1",
        choices: [
          { id: "a", text: "คำตอบที่ถูก" },
          { id: "b", text: "คำตอบที่ผิด" },
        ],
        answer: "a",
        time_limit_sec: 20,
      }),
      "seed question",
    );
  });

  test.afterAll(async () => {
    const db = adminDb();
    if (sessionId) await db.from("live_sessions").delete().eq("id", sessionId);
    await db.from("live_quizzes").delete().eq("id", quizId);
    await db.from("pets").delete().eq("user_id", FX.student.id);
    await db.from("pet_wallets").delete().eq("user_id", FX.student.id);
    await db.from("pet_point_grants").delete().eq("user_id", FX.student.id);
  });

  test("first egg, session points, hatch, partner switch, egg purchase", async ({ browser }) => {
    const instructorCtx = await browser.newContext({ storageState: STATE.instructor });
    const studentCtx = await browser.newContext({ storageState: STATE.student });
    try {
      const instructor = await instructorCtx.newPage();
      const student = await studentCtx.newPage();

      // 1. Instructor opens a room (restrict_to_course=false so the fixture student may join)
      const createRes = await instructor.request.post("/api/live", {
        data: { quiz_id: quizId, course_id: FX.course.id, restrict_to_course: false, team_mode: false },
      });
      expect(createRes.status()).toBe(200);
      const room = await createRes.json();
      sessionId = room.id;

      // 2. Fresh student joins by PIN -> firstEgg + lobby egg card
      await student.goto("/s/live");
      await student.getByPlaceholder("123456").fill(room.pin);
      const joinPromise = student.waitForResponse((r) => r.url().includes("/api/live/join") && r.request().method() === "POST");
      await student.getByRole("button", { name: /เข้าร่วม/i }).click();
      const joinBody = await (await joinPromise).json();
      expect(joinBody.firstEgg).toBe(true);
      await expect(student.getByText("ได้ไข่ใบแรกแล้ว")).toBeVisible({ timeout: 15_000 });

      const meBefore = await (await student.request.get("/api/pets/me")).json();
      expect(meBefore.egg).not.toBeNull();
      expect(meBefore.partner).toBeNull();
      expect(meBefore.pets).toEqual([]);
      expect(meBefore.balance).toBe(0);

      // 3. Host starts, student answers right, host ends the room
      const startRes = await instructor.request.post(`/api/live/${sessionId}/advance`, { data: { action: "start" } });
      expect(startRes.ok()).toBe(true);
      const answerPromise = student.waitForResponse((r) => r.url().includes(`/api/live/${sessionId}/answer`) && r.request().method() === "POST");
      await student.getByRole("button", { name: /คำตอบที่ถูก/ }).click();
      expect((await answerPromise).ok()).toBe(true);
      const endRes = await instructor.request.post(`/api/live/${sessionId}/advance`, { data: { action: "end" } });
      expect(endRes.ok()).toBe(true);

      // 4. Student ended screen shows the wallet gain; DB agrees
      const { data: answers } = await adminDb().from("live_answers").select("points").eq("session_id", sessionId).eq("user_id", FX.student.id);
      const gain = (answers ?? []).reduce((n, a) => n + a.points, 0);
      expect(gain).toBeGreaterThan(0);
      await expect(student.getByText("แต้มเข้ากระเป๋า")).toBeVisible({ timeout: 20_000 });
      await expect(student.getByText(`+${gain.toLocaleString()}`, { exact: true })).toBeVisible({ timeout: 20_000 });
      const meEnded = await (await student.request.get("/api/pets/me")).json();
      expect(meEnded.balance).toBe(gain);
      expect(meEnded.lastGrant).toMatchObject({ sessionId, points: gain });
      // The live page auto-hatches the first-join egg once the game starts: the first pet becomes the partner.
      await expect.poll(async () => (await (await student.request.get("/api/pets/me")).json()).egg, { timeout: 20_000 }).toBeNull();
      const meAuto = await (await student.request.get("/api/pets/me")).json();
      expect(meAuto.pets).toHaveLength(1);
      expect(meAuto.partner?.id).toBe(meAuto.pets[0].id);
      const first = meAuto.pets[0];
      const db = adminDb();

      // 5. /s/pets: buy an egg (seed points), tap it 3 times -> second pet revealed, partner stays the first
      must(await db.from("pet_wallets").update({ balance: 500 }).eq("user_id", FX.student.id), "seed balance for first buy");
      await student.goto("/s/pets");
      const firstBuy = student.getByRole("button", { name: /สุ่มไข่ใบใหม่/ });
      await expect(firstBuy).toBeEnabled({ timeout: 15_000 });
      const firstBuyPromise = student.waitForResponse((r) => r.url().endsWith("/api/pets/egg") && r.request().method() === "POST");
      await firstBuy.click();
      expect((await firstBuyPromise).status()).toBe(201);
      await student.getByRole("button", { name: "แตะไข่เพื่อฟัก" }).click();
      const hatchPromise = student.waitForResponse((r) => /\/api\/pets\/[^/]+\/hatch$/.test(r.url()) && r.request().method() === "POST");
      for (let i = 0; i < 3; i++) await student.getByRole("button", { name: "แตะไข่" }).click();
      expect((await hatchPromise).ok()).toBe(true);
      await expect(student.getByText("ตัวใหม่!")).toBeVisible({ timeout: 15_000 });

      const meHatched = await (await student.request.get("/api/pets/me")).json();
      expect(meHatched.egg).toBeNull();
      expect(meHatched.pets).toHaveLength(2);
      expect(meHatched.pets.filter((p) => p.isPartner)).toHaveLength(1);
      expect(meHatched.partner?.id).toBe(first.id);

      // 6. Collection: seed a third hatched pet (service role), switch the partner to it
      const { data: otherSpecies, error: spErr } = await db.from("pet_species").select("id, name").eq("active", true).not("id", "in", `(${meHatched.pets.map((p) => p.speciesId).join(",")})`).limit(1).single();
      must({ error: spErr }, "pick second species");
      const { data: second, error: insErr } = await db
        .from("pets")
        .insert({ user_id: FX.student.id, species_id: otherSpecies.id, hatched_at: new Date().toISOString(), source: "bought" })
        .select("id")
        .single();
      must({ error: insErr }, "seed second pet");

      await student.goto("/s/pets/collection");
      await student.getByRole("button", { name: new RegExp(`^${otherSpecies.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).click();
      const partnerPromise = student.waitForResponse((r) => r.url().endsWith(`/api/pets/${second.id}/partner`) && r.request().method() === "POST");
      await student.getByRole("button", { name: "ตั้งเป็นคู่หู" }).click();
      expect((await partnerPromise).ok()).toBe(true);
      await expect(student.getByText("คู่หูใน quiz", { exact: true })).toBeVisible();
      const meSwitched = await (await student.request.get("/api/pets/me")).json();
      expect(meSwitched.partner?.id).toBe(second.id);
      expect(meSwitched.pets.filter((p) => p.isPartner)).toHaveLength(1);

      // 7. Buy an egg (seed enough points), then the buy button is disabled while the egg is pending
      must(await db.from("pet_wallets").update({ balance: 500 }).eq("user_id", FX.student.id), "seed balance");
      await student.goto("/s/pets");
      const buy = student.getByRole("button", { name: /สุ่มไข่ใบใหม่/ });
      await expect(buy).toBeEnabled({ timeout: 15_000 });
      const buyPromise = student.waitForResponse((r) => r.url().endsWith("/api/pets/egg") && r.request().method() === "POST");
      await buy.click();
      expect((await buyPromise).status()).toBe(201);
      await expect(buy).toBeDisabled();
      await expect(student.getByText("ฟักไข่ใบนี้ก่อน แล้วค่อยสุ่มใบต่อไป")).toBeVisible();
      const meBought = await (await student.request.get("/api/pets/me")).json();
      expect(meBought.egg).not.toBeNull();
      expect(meBought.balance).toBe(300);
    } finally {
      await instructorCtx.close();
      await studentCtx.close();
    }
  });
});
