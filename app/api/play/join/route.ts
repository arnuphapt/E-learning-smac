import { type NextRequest } from "next/server";
import { json } from "@/lib/live-server";
import { GUEST_COOKIE, GUEST_TTL_SECONDS, newGuestId, readGuest, signGuest } from "@/lib/live-guest";
import { supabaseAdmin } from "@/lib/supabase-admin";

// Public: joins a room as a guest (no account). Only rooms the host opened to guests.
export async function POST(req: NextRequest) {
  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const body = (rawBody && typeof rawBody === "object" ? rawBody : {}) as { pin?: unknown; name?: unknown };
    const pin = typeof body.pin === "string" ? body.pin.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";

    if (!/^\d{6}$/.test(pin)) return json({ error: "PIN ต้องเป็นตัวเลข 6 หลัก" }, 400);
    if (name.length < 1 || name.length > 30) return json({ error: "ชื่อที่จะแสดงต้องมี 1-30 ตัวอักษร" }, 400);

    const db = supabaseAdmin();
    const { data: session, error: sErr } = await db
      .from("live_sessions")
      .select("id, allow_guests")
      .eq("pin", pin)
      .neq("phase", "ended")
      .maybeSingle();
    if (sErr) throw sErr;
    if (!session) return json({ error: "ไม่พบห้อง" }, 404);
    if (!session.allow_guests) return json({ error: "ห้องนี้ไม่เปิดให้บุคคลภายนอก กรุณาเข้าสู่ระบบเพื่อเข้าร่วม" }, 403);

    // The same browser joining the same room again stays the same player and keeps its score.
    const guestId = (await readGuest(req.cookies.get(GUEST_COOKIE)?.value, session.id)) ?? newGuestId();

    const { data: status, error: joinErr } = await db.rpc("live_join_guest", {
      p_session: session.id,
      p_user: guestId,
      p_name: name,
    });
    if (joinErr) throw joinErr;
    if (status === "closed") return json({ error: "ไม่พบห้อง" }, 404);
    if (status === "full") return json({ error: "ห้องนี้มีผู้เล่นภายนอกเต็มแล้ว" }, 409);
    if (status !== "ok") throw new Error("Unexpected guest join status");

    const res = json({ id: session.id });
    res.cookies.set(GUEST_COOKIE, await signGuest(guestId, session.id), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/api/play",
      maxAge: GUEST_TTL_SECONDS,
    });
    return res;
  } catch (e) {
    console.error("Guest join failed:", e instanceof Error ? e.message : e);
    return json({ error: "เข้าร่วมห้องไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" }, 500);
  }
}
