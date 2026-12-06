/**
 * Repeatable dev-only integration test for 20261205000000_pet_system.sql.
 *
 * Usage:
 *   node scripts/test-pet-system.dev.mjs
 *
 * Safety:
 *   - Reads `.env.local` and aborts unless NEXT_PUBLIC_SUPABASE_URL targets the
 *     E-learning-smac dev project (`nznvvtjvldroynmqhnkf`) and not prod (`qsvwabaxqtbrxrwrqtih`).
 *   - Uses unique `test_pet_<timestamp>_*` fixtures and cleans them up in `finally`.
 *   - Kept outside `tests/` so `npm test` (`node --test tests/`) stays DB-free.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";

dotenv.config({ path: path.resolve(".env.local"), quiet: true });

const DEV_PROJECT_REF = "nznvvtjvldroynmqhnkf";
const PROD_PROJECT_REF = "qsvwabaxqtbrxrwrqtih";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

if (supabaseUrl.includes(PROD_PROJECT_REF) || !supabaseUrl.includes(DEV_PROJECT_REF)) {
  throw new Error(
    `Refusing to run: NEXT_PUBLIC_SUPABASE_URL must point to dev (${DEV_PROJECT_REF}) and never prod, got "${supabaseUrl}"`,
  );
}
if (!serviceRoleKey || !anonKey) {
  throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local");
}

const clientOpts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(supabaseUrl, serviceRoleKey, clientOpts);
const anon = createClient(supabaseUrl, anonKey, clientOpts);

const tag = `test_pet_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
const hostId = randomUUID();
const [s1, s2, s3, s4, s5, s6] = Array.from({ length: 6 }, () => randomUUID());
const STATS_USERS = 10;
const STATS_PER_USER = 100;
const statsUsers = Array.from({ length: STATS_USERS }, () => randomUUID());
const allUsers = [hostId, s1, s2, s3, s4, s5, s6, ...statsUsers];
const sessionIds = [];

const rpc = (fn, args) => admin.rpc(fn, args);

async function expectErr(promise, message, label) {
  const { error } = await promise;
  assert.ok(error, `${label}: expected error "${message}" but call succeeded`);
  assert.equal(error.message, message, `${label}: unexpected error ${error.message}`);
  return error;
}

async function pets(userId) {
  const { data, error } = await admin.from("pets").select("*").eq("user_id", userId).order("created_at");
  assert.equal(error, null, error?.message);
  return data;
}

async function wallet(userId) {
  const { data, error } = await admin.from("pet_wallets").select("*").eq("user_id", userId).maybeSingle();
  assert.equal(error, null, error?.message);
  return data;
}

async function seedSession({ title, players }) {
  const { data: course, error: courseErr } = await admin.from("courses_all").select("id").limit(1).single();
  if (courseErr || !course) throw new Error(`Failed to fetch a course_id: ${courseErr?.message}`);

  const total = 2;
  const { data: session, error: sessErr } = await admin
    .from("live_sessions")
    .insert({
      pin: String(Math.floor(100000 + Math.random() * 899999)),
      host_id: hostId,
      title,
      total,
      course_id: course.id,
      phase: "question",
      current_index: total - 1,
    })
    .select("id")
    .single();
  if (sessErr || !session) throw new Error(`Insert live_sessions failed: ${sessErr?.message}`);
  sessionIds.push(session.id);

  const { error: qErr } = await admin.from("live_session_questions").insert(
    Array.from({ length: total }, (_, idx) => ({
      session_id: session.id,
      idx,
      text: `${tag} Q${idx + 1}`,
      choices: ["A", "B"],
      answer: "A",
      time_limit_sec: 20,
      points: 10,
    })),
  );
  if (qErr) throw new Error(`Insert live_session_questions failed: ${qErr.message}`);

  const { error: pErr } = await admin.from("live_players").insert(
    players.map((p) => ({ session_id: session.id, user_id: p.userId, display_name: `${tag}_${p.userId.slice(0, 4)}` })),
  );
  if (pErr) throw new Error(`Insert live_players failed: ${pErr.message}`);

  const answers = players.flatMap((p) =>
    p.pointsPerQuestion == null
      ? []
      : Array.from({ length: total }, (_, idx) => ({
          session_id: session.id,
          question_idx: idx,
          user_id: p.userId,
          chosen: "A",
          correct: true,
          points: p.pointsPerQuestion,
        })),
  );
  if (answers.length > 0) {
    const { error: aErr } = await admin.from("live_answers").insert(answers);
    if (aErr) throw new Error(`Insert live_answers failed: ${aErr.message}`);
  }
  return session.id;
}

async function run() {
  try {
    const { error: usersErr } = await admin.from("users").insert(
      allUsers.map((id, i) => ({
        id,
        name: `${tag}_${i}`,
        email: `${tag}_${i}@example.test`,
        role: id === hostId ? "instructor" : "student",
      })),
    );
    if (usersErr) throw new Error(`Insert users failed: ${usersErr.message}`);

    // 0. Constants + seed sanity
    assert.equal((await rpc("pet_egg_price")).data, 200);
    assert.equal((await rpc("pet_rare_chance")).data, 0.15);
    assert.equal((await rpc("pet_legendary_chance")).data, 0.03);
    const { data: species } = await admin.from("pet_species").select("id, tier, active, model_path");
    assert.ok(species.length > 0, "pet_species must be seeded");
    assert.ok(species.some((s) => s.id === "Alpaca_Baby" && s.tier === "common"), "Alpaca_Baby common must exist");
    assert.ok(species.every((s) => s.model_path === `pets/${s.id}.glb`), "model_path must be pets/<id>.glb");
    const validSpecies = new Map(species.map((s) => [s.id, s.tier]));
    console.log(
      `seed: ${species.length} species (common ${species.filter((s) => s.tier === "common").length}, rare ${species.filter((s) => s.tier === "rare").length})`,
    );

    // 1. pet_grant_first_egg: once, repeat false, concurrent -> exactly one, existing pets -> none
    assert.equal((await rpc("pet_grant_first_egg", { p_user: s1 })).data, true, "first call grants egg");
    assert.equal((await rpc("pet_grant_first_egg", { p_user: s1 })).data, false, "repeat call grants nothing");
    const s1Eggs = await pets(s1);
    assert.equal(s1Eggs.length, 1);
    assert.equal(s1Eggs[0].source, "first_join");
    assert.equal(s1Eggs[0].species_id, null);
    assert.equal(s1Eggs[0].hatched_at, null);
    assert.equal(s1Eggs[0].is_partner, false);

    const [c1, c2] = await Promise.all([
      rpc("pet_grant_first_egg", { p_user: s2 }),
      rpc("pet_grant_first_egg", { p_user: s2 }),
    ]);
    assert.equal(c1.error, null, c1.error?.message);
    assert.equal(c2.error, null, c2.error?.message);
    assert.equal([c1.data, c2.data].filter((v) => v === true).length, 1, "exactly one concurrent grant");
    assert.equal((await pets(s2)).length, 1, "concurrent first-egg creates one egg");

    // user who already has a pet row (hatched) gets nothing
    const { error: preErr } = await admin.from("pets").insert({
      user_id: s3,
      species_id: "Alpaca_Baby",
      hatched_at: new Date().toISOString(),
      is_partner: true,
      source: "bought",
    });
    assert.equal(preErr, null, preErr?.message);
    assert.equal((await rpc("pet_grant_first_egg", { p_user: s3 })).data, false, "user with pets gets no egg");
    assert.equal((await pets(s3)).length, 1);

    // 2. pet_grant_session via live_session_end: s4 has no pets, 2x10 pts; s5 no pets, 0 pts; s3 has pet
    const sessionA = await seedSession({
      title: `${tag}_A`,
      players: [
        { userId: s4, pointsPerQuestion: 10 },
        { userId: s5, pointsPerQuestion: null },
        { userId: s3, pointsPerQuestion: 5 },
      ],
    });
    const end1 = await rpc("live_session_end", { p_session: sessionA, p_expected_phase: "question", p_expected_index: 1 });
    assert.equal(end1.error, null, end1.error?.message);
    assert.equal(end1.data, "ok");

    const w4 = await wallet(s4);
    assert.deepEqual([w4.balance, w4.lifetime], [20, 20], "s4 credited 20");
    const w5 = await wallet(s5);
    assert.deepEqual([w5.balance, w5.lifetime], [0, 0], "s5 credited 0 (wallet row exists)");
    const w3 = await wallet(s3);
    assert.deepEqual([w3.balance, w3.lifetime], [10, 10], "s3 credited 10");
    const s4Pets = await pets(s4);
    assert.equal(s4Pets.length, 1, "s4 (no pets) gets a first_join egg at session end");
    assert.equal(s4Pets[0].source, "first_join");
    assert.equal((await pets(s5)).length, 1, "s5 (no pets, 0 pts) also gets an egg");
    assert.equal((await pets(s3)).length, 1, "s3 (has pet) gets no extra egg");
    const { data: grantsA } = await admin.from("pet_point_grants").select("*").eq("session_id", sessionA);
    assert.equal(grantsA.length, 3, "one grant row per player");

    // repeat: ended path of live_session_end, and direct calls (sequential + concurrent) add nothing
    const endAgain = await rpc("live_session_end", { p_session: sessionA, p_expected_phase: "ended", p_expected_index: 1 });
    assert.equal(endAgain.data, "ok");
    assert.equal((await rpc("pet_grant_session", { p_session: sessionA })).data, 0, "repeat grant credits nobody");
    const conc = await Promise.all([
      rpc("pet_grant_session", { p_session: sessionA }),
      rpc("pet_grant_session", { p_session: sessionA }),
    ]);
    assert.deepEqual(conc.map((r) => r.data), [0, 0]);
    assert.equal((await wallet(s4)).balance, 20, "wallet unchanged after repeat grants");
    assert.equal((await pets(s4)).length, 1);

    // second, different session adds again (s4 +10)
    const sessionB = await seedSession({ title: `${tag}_B`, players: [{ userId: s4, pointsPerQuestion: 5 }] });
    await rpc("live_session_end", { p_session: sessionB, p_expected_phase: "question", p_expected_index: 1 });
    const w4b = await wallet(s4);
    assert.deepEqual([w4b.balance, w4b.lifetime], [30, 30], "second session accumulates");
    // concurrent end of the same fresh session credits exactly once
    const sessionC = await seedSession({ title: `${tag}_C`, players: [{ userId: s4, pointsPerQuestion: 5 }] });
    await Promise.all([
      rpc("live_session_end", { p_session: sessionC, p_expected_phase: "question", p_expected_index: 1 }),
      rpc("live_session_end", { p_session: sessionC, p_expected_phase: "question", p_expected_index: 1 }),
    ]);
    assert.equal((await wallet(s4)).balance, 40, "concurrent end credits once");
    await admin.from("pet_wallets").update({ balance: 20, lifetime: 20 }).eq("user_id", s4);

    // 3. s4 story: pending egg blocks buy; hatch; insufficient; buy; partner rules
    await expectErr(rpc("pet_buy_egg", { p_user: s4 }), "egg_pending", "buy with pending egg");

    await expectErr(rpc("pet_hatch", { p_user: s5, p_pet: s4Pets[0].id }), "not_owner", "hatch by non-owner");
    await expectErr(rpc("pet_hatch", { p_user: s4, p_pet: randomUUID() }), "not_owner", "hatch unknown pet");

    const h1 = (await rpc("pet_hatch", { p_user: s4, p_pet: s4Pets[0].id })).data;
    assert.equal(h1.length, 1);
    assert.equal(h1[0].pet_id, s4Pets[0].id);
    assert.ok(validSpecies.has(h1[0].species_id), "hatched species valid");
    assert.equal(h1[0].tier, validSpecies.get(h1[0].species_id));
    assert.equal(h1[0].is_partner, true, "first hatched pet becomes partner");
    const h1Again = (await rpc("pet_hatch", { p_user: s4, p_pet: s4Pets[0].id })).data;
    assert.deepEqual(h1Again, h1, "hatch is idempotent");
    const [c3, c4] = await Promise.all([
      rpc("pet_hatch", { p_user: s5, p_pet: (await pets(s5))[0].id }),
      rpc("pet_hatch", { p_user: s5, p_pet: (await pets(s5))[0].id }),
    ]);
    assert.deepEqual(c3.data, c4.data, "concurrent hatch returns the same result");

    const short = await expectErr(rpc("pet_buy_egg", { p_user: s4 }), "insufficient_points", "buy with 20 points");
    assert.equal(short.details, "180", "shortfall in DETAIL");
    await expectErr(rpc("pet_buy_egg", { p_user: s6 }), "insufficient_points", "buy without wallet");

    await admin.from("pet_wallets").update({ balance: 500, lifetime: 500 }).eq("user_id", s4);
    const bought = (await rpc("pet_buy_egg", { p_user: s4 })).data;
    assert.ok(bought, "buy returns pet id");
    const w4c = await wallet(s4);
    assert.equal(w4c.balance, 300, "price deducted");
    assert.equal(w4c.lifetime, 500, "lifetime untouched by spending");
    const egg2 = (await pets(s4)).find((p) => p.id === bought);
    assert.equal(egg2.source, "bought");
    assert.equal(egg2.hatched_at, null);
    await expectErr(rpc("pet_buy_egg", { p_user: s4 }), "egg_pending", "second buy while egg pending");

    // set_partner on an unhatched egg is refused; not-owner refused
    await expectErr(rpc("pet_set_partner", { p_user: s4, p_pet: bought }), "not_hatched", "partner on egg");
    await expectErr(rpc("pet_set_partner", { p_user: s5, p_pet: bought }), "not_owner", "partner by non-owner");

    const h2 = (await rpc("pet_hatch", { p_user: s4, p_pet: bought })).data;
    assert.equal(h2[0].is_partner, false, "second pet is not auto-partner");
    assert.equal((await rpc("pet_set_partner", { p_user: s4, p_pet: bought })).data, true);
    let partners = (await pets(s4)).filter((p) => p.is_partner);
    assert.deepEqual(partners.map((p) => p.id), [bought], "partner moved");
    await rpc("pet_set_partner", { p_user: s4, p_pet: s4Pets[0].id });
    await Promise.all([
      rpc("pet_set_partner", { p_user: s4, p_pet: bought }),
      rpc("pet_set_partner", { p_user: s4, p_pet: s4Pets[0].id }),
    ]);
    partners = (await pets(s4)).filter((p) => p.is_partner);
    assert.equal(partners.length, 1, "exactly one partner after concurrent switches");

    // concurrent buy: two calls, balance for both, only one egg
    const [b1, b2] = await Promise.all([rpc("pet_buy_egg", { p_user: s4 }), rpc("pet_buy_egg", { p_user: s4 })]);
    assert.equal([b1, b2].filter((r) => !r.error).length, 1, "exactly one concurrent buy succeeds");
    assert.equal((await wallet(s4)).balance, 100, "only one price deducted");

    // 4. RLS: no client access
    const { data: anonPets, error: anonPetsErr } = await anon.from("pets").select("id").limit(5);
    assert.ok(anonPetsErr || (anonPets ?? []).length === 0, "anon must not read pets");
    const { error: anonInsErr } = await anon
      .from("pet_wallets")
      .insert({ user_id: s1, balance: 99999, lifetime: 99999 });
    assert.ok(anonInsErr, "anon must not write wallets");
    const { error: anonRpcErr } = await anon.rpc("pet_buy_egg", { p_user: s1 });
    assert.ok(anonRpcErr, "anon must not execute pet RPCs");

    // 5. Rarity stats: STATS_USERS x STATS_PER_USER hatches (a user can only hold one pending egg)
    const tally = { common: 0, rare: 0, legendary: 0 };
    await Promise.all(
      statsUsers.map(async (userId) => {
        for (let i = 0; i < STATS_PER_USER; i++) {
          const { data: egg, error: eggErr } = await admin
            .from("pets")
            .insert({ user_id: userId, source: "bought" })
            .select("id")
            .single();
          assert.equal(eggErr, null, eggErr?.message);
          const { data, error } = await rpc("pet_hatch", { p_user: userId, p_pet: egg.id });
          assert.equal(error, null, error?.message);
          tally[data[0].tier] += 1;
        }
      }),
    );
    const total = tally.common + tally.rare + tally.legendary;
    const rareRate = tally.rare / total;
    console.log(
      `rarity stats: ${total} hatches, common ${tally.common}, rare ${tally.rare} (${(rareRate * 100).toFixed(1)}%, expected 15%), legendary ${tally.legendary} (${((tally.legendary / total) * 100).toFixed(1)}%, expected 3%)`,
    );
    assert.equal(total, STATS_USERS * STATS_PER_USER);
    assert.ok(rareRate > 0.1 && rareRate < 0.2, `rare rate ${rareRate} outside 10-20%`);

    console.log("PASS: all pet system dev DB checks succeeded", { tag });
  } finally {
    if (sessionIds.length > 0) {
      await admin.from("live_sessions").delete().in("id", sessionIds);
    }
    // users delete cascades pets, pet_wallets, pet_point_grants, live_players, live_answers
    await admin.from("users").delete().in("id", allUsers);
  }
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
