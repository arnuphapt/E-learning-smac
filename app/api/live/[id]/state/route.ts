import { type NextRequest } from "next/server";
import { json, getLiveCaller } from "@/lib/live-server";
import { loadLiveState } from "@/lib/live-state";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await getLiveCaller(req);
    if (caller.error) return caller.error;

    const { id } = await params;
    const state = id ? await loadLiveState(caller.db, id, caller.callerId) : null;
    return state ? json(state) : json({ error: "Not found" }, 404);
  } catch (e) {
    console.error("Live session state failed:", e instanceof Error ? e.message : e);
    return json({ error: "Failed to load live session state" }, 500);
  }
}
