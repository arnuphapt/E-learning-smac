// Live quiz guests: the cookie is bound to one room and is never interchangeable with a NextAuth session token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decode, encode } from "next-auth/jwt";

process.env.NEXTAUTH_SECRET = "test-secret";
const { guestIpKey, isGuestId, maskForGuest, newGuestId, readGuest, signGuest } = await import("../lib/live-guest.ts");
const secret = process.env.NEXTAUTH_SECRET;

test("guest ids are marked and unique; account ids are not guests", () => {
  assert.equal(isGuestId(newGuestId()), true);
  assert.notEqual(newGuestId(), newGuestId());
  assert.equal(isGuestId("u_1"), false);
});

test("a guest cookie opens its own room only", async () => {
  const id = newGuestId();
  const cookie = await signGuest(id, "room-1");
  assert.equal(await readGuest(cookie, "room-1"), id);
  assert.equal(await readGuest(cookie, "room-2"), null);
});

test("missing, broken or expired cookies are refused", async () => {
  assert.equal(await readGuest(undefined, "room-1"), null);
  assert.equal(await readGuest("garbage", "room-1"), null);
  const expired = await encode({ token: { sub: newGuestId(), room: "room-1" }, secret, salt: "live-guest", maxAge: -60 });
  assert.equal(await readGuest(expired, "room-1"), null);
});

test("a guest cookie is not a session token, and a session token is not a guest cookie", async () => {
  const cookie = await signGuest(newGuestId(), "room-1");
  await assert.rejects(decode({ token: cookie, secret }));
  const session = await encode({ token: { sub: "guest:x", room: "room-1" }, secret });
  assert.equal(await readGuest(session, "room-1"), null);
});

test("a signed cookie can never carry an account id", async () => {
  assert.equal(await readGuest(await signGuest("u_1", "room-1"), "room-1"), null);
});

test("a guest never sees an account's id, name or email on the leaderboard", () => {
  const me = newGuestId();
  const rows = [
    { userId: "u_1", name: "Somchai Jaidee", score: 30, rank: 1 },
    { userId: "u_2", name: "somying@example.com", score: 20, rank: 2 },
    { userId: newGuestId(), name: "nick", score: 10, rank: 3 },
    { userId: me, name: "me", score: 5, rank: 4 },
  ];
  const out = maskForGuest(rows, me);
  assert.doesNotMatch(JSON.stringify(out), /u_1|u_2|Somchai|somying|example\.com/);
  assert.deepEqual(out.map((r) => r.name), ["ผู้ใช้ในระบบ", "ผู้ใช้ในระบบ", "nick", "me"]);
  assert.deepEqual(out.map((r) => r.userId), ["player-1", "player-2", "player-3", me]);
  assert.deepEqual(out.map((r) => r.score), [30, 20, 10, 5]);
  assert.equal(maskForGuest(undefined, me), undefined);
});

test("the rate-limit key follows the first forwarded IP and never contains it", () => {
  const key = (h) => guestIpKey(new Headers(h));
  const a = key({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" });
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, key({ "x-real-ip": "203.0.113.7" }));
  assert.notEqual(a, key({ "x-forwarded-for": "203.0.113.8" }));
  assert.equal(key({}), key({ "x-real-ip": "unknown" }));
});
