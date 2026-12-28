import type { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { json } from "@/lib/live-server";

/** Reads { question_idx, chosen } from the request and submits it for `userId` (an account or a guest id). */
export async function submitLiveAnswer(
  db: SupabaseClient<Database>,
  req: Request,
  sessionId: string,
  userId: string
): Promise<NextResponse> {
  const rawBody: unknown = await req.json().catch(() => null);
  const { question_idx, chosen } = (
    rawBody && typeof rawBody === "object" ? rawBody : {}
  ) as { question_idx?: unknown; chosen?: unknown };

  if (
    typeof question_idx !== "number" ||
    !Number.isInteger(question_idx) ||
    question_idx < 0 ||
    typeof chosen !== "string" ||
    !chosen
  ) {
    return json({ error: "question_idx and chosen are required" }, 400);
  }

  const nowMs = Date.now();
  const { data: status, error } = await db.rpc("live_answer_submit", {
    p_session: sessionId,
    p_user: userId,
    p_idx: question_idx,
    p_chosen: chosen,
    p_now: new Date(nowMs).toISOString(),
  });
  if (error) throw error;
  if (status === "not_player") {
    return json({ error: "Forbidden: Caller is not a player of this session" }, 403);
  }
  if (status === "closed") {
    return json({ error: "ไม่อยู่ในช่วงตอบคำถามข้อนี้" }, 409);
  }
  if (status === "late") {
    return json({ error: "หมดเวลา" }, 409);
  }
  if (status === "invalid") {
    return json({ error: "Invalid choice" }, 400);
  }
  if (status === "duplicate") {
    return json({ error: "ตอบไปแล้ว" }, 409);
  }
  if (status !== "ok") throw new Error("Unexpected answer status");

  return json({ ok: true });
}
