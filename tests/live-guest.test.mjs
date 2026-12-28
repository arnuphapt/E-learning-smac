// Live quiz guests: the cookie is bound to one room and is never interchangeable with a NextAuth session token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decode, encode } from "next-auth/jwt";

process.env.NEXTAUTH_SECRET = "test-secret";
const { isGuestId, newGuestId, readGuest, signGuest } = await import("../lib/live-guest.ts");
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
