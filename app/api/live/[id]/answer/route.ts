import { type NextRequest } from "next/server";
import { json, getLiveCaller } from "@/lib/live-server";
import { submitLiveAnswer } from "@/lib/live-answer";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await getLiveCaller(req);
    if (caller.error) return caller.error;
    const { db, callerId } = caller;

    const { id } = await params;
    if (!id) return json({ error: "Session not found" }, 404);

    return await submitLiveAnswer(db, req, id, callerId);
  } catch (e) {
    console.error("Live answer failed:", e instanceof Error ? e.message : e);
    return json({ error: "Failed to submit answer" }, 500);
  }
}
