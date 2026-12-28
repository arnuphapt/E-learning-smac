import { type NextRequest } from "next/server";
import { json } from "@/lib/live-server";
import { GUEST_COOKIE, maskForGuest, readGuest } from "@/lib/live-guest";
import { loadLiveState } from "@/lib/live-state";
import { supabaseAdmin } from "@/lib/supabase-admin";

const NO_ACCESS = "ไม่พบสิทธิ์เข้าห้องนี้ กรุณากรอก PIN อีกครั้ง";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guestId = await readGuest(req.cookies.get(GUEST_COOKIE)?.value, id);
    if (!guestId) return json({ error: NO_ACCESS }, 401);

    const state = await loadLiveState(supabaseAdmin(), id, guestId);
    if (!state) return json({ error: NO_ACCESS }, 404);
    return json({ ...state, top5: maskForGuest(state.top5, guestId), top3: maskForGuest(state.top3, guestId) });
  } catch (e) {
    console.error("Guest state failed:", e instanceof Error ? e.message : e);
    return json({ error: "โหลดห้องควิซไม่สำเร็จ" }, 500);
  }
}
