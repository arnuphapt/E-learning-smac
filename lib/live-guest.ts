// Live quiz guests: people without an account who join ONE room with its PIN and a nickname (page /play).
// The identity is a signed HttpOnly cookie naming the guest and that room. No users row, no NextAuth session, no
// Supabase JWT: the only thing it opens is /api/play/<that room>.
import { createHmac, randomUUID } from "node:crypto";
import { decode, encode } from "next-auth/jwt";

export const GUEST_COOKIE = "live_guest";
export const GUEST_TTL_SECONDS = 12 * 60 * 60;

// The salt derives a different key from the session cookie's, so neither token is ever accepted as the other.
const SALT = "live-guest";
const PREFIX = "guest:"; // also known to the SQL: 20261228000000_live_guests.sql

const secret = (): string => {
  const s = process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("NEXTAUTH_SECRET is not set");
  return s;
};

export const isGuestId = (userId: string): boolean => userId.startsWith(PREFIX);
export const newGuestId = (): string => PREFIX + randomUUID();

// shortcut: IPv6 callers are limited per address, not per /64; group by prefix if address rotation shows up.
/** Rate-limit key for the caller. The raw IP is never stored. Vercel overwrites x-forwarded-for. */
export function guestIpKey(headers: Headers): string {
  const ip = headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip")?.trim() || "unknown";
  return createHmac("sha256", secret()).update(ip).digest("hex");
}

/** Leaderboard rows as a guest may see them: account ids and names hidden, other guests' nicknames kept, own row as is. */
export function maskForGuest(rows: unknown, me: string) {
  return Array.isArray(rows)
    ? (rows as { userId: string; name: string }[]).map((r, i) =>
        r.userId === me
          ? r
          : { ...r, userId: `player-${i + 1}`, name: isGuestId(r.userId) ? r.name : "ผู้ใช้ในระบบ" }
      )
    : undefined;
}

export function signGuest(guestId: string, sessionId: string): Promise<string> {
  return encode({ token: { sub: guestId, room: sessionId }, secret: secret(), salt: SALT, maxAge: GUEST_TTL_SECONDS });
}

/** The guest id in the cookie, only if it was issued for `sessionId`; null when missing, expired, forged or for another room. */
export async function readGuest(cookie: string | undefined, sessionId: string): Promise<string | null> {
  if (!cookie) return null;
  const token = await decode({ token: cookie, secret: secret(), salt: SALT }).catch(() => null);
  if (!token || token.room !== sessionId || typeof token.sub !== "string" || !isGuestId(token.sub)) return null;
  return token.sub;
}
