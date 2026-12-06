import { type NextRequest } from "next/server";
import { getLiveCaller, json } from "@/lib/live-server";
import { isUuid, loadPetMe, type PetDb } from "@/lib/pets";

export async function GET(req: NextRequest) {
  try {
    const caller = await getLiveCaller(req);
    if (caller.error) return caller.error;
    const rawSessionId = req.nextUrl.searchParams.get("sessionId");
    const sessionId = isUuid(rawSessionId) ? rawSessionId : undefined;
    return json(await loadPetMe(caller.db as unknown as PetDb, caller.callerId, sessionId));
  } catch (e) {
    console.error("GET /api/pets/me failed:", e instanceof Error ? e.message : e);
    return json({ error: "ไม่สามารถโหลดข้อมูลสัตว์ได้" }, 500);
  }
}
