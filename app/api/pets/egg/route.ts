import { type NextRequest } from "next/server";
import { getLiveCaller, json } from "@/lib/live-server";
import { petRpcErrorResponse, type PetDb } from "@/lib/pets";

export async function POST(req: NextRequest) {
  try {
    const caller = await getLiveCaller(req);
    if (caller.error) return caller.error;
    const { db, callerId } = caller;

    const { data: petId, error } = await (db as unknown as PetDb).rpc("pet_buy_egg", { p_user: callerId });
    if (error) {
      const res = petRpcErrorResponse(error);
      if (res) return res;
      throw error;
    }
    return json({ id: petId }, 201);
  } catch (e) {
    console.error("POST /api/pets/egg failed:", e instanceof Error ? e.message : e);
    return json({ error: "ไม่สามารถสุ่มไข่ได้" }, 500);
  }
}
