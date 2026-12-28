import { type NextRequest } from "next/server";
import { submitLiveAnswer } from "@/lib/live-answer";
import { json } from "@/lib/live-server";
import { GUEST_COOKIE, readGuest } from "@/lib/live-guest";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guestId = await readGuest(req.cookies.get(GUEST_COOKIE)?.value, id);
    if (!guestId) return json({ error: "ไม่พบสิทธิ์เข้าห้องนี้ กรุณากรอก PIN อีกครั้ง" }, 401);
    return await submitLiveAnswer(supabaseAdmin(), req, id, guestId);
  } catch (e) {
    console.error("Guest answer failed:", e instanceof Error ? e.message : e);
    return json({ error: "ส่งคำตอบไม่สำเร็จ" }, 500);
  }
}
