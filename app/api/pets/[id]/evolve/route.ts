import { type NextRequest } from "next/server";
import { getLiveCaller, json } from "@/lib/live-server";
import { isUuid, loadPetItem, petRpcErrorResponse, type PetDb } from "@/lib/pets";

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await props.params;
    if (!isUuid(id)) return json({ error: "รหัสสัตว์ไม่ถูกต้อง" }, 400);

    const caller = await getLiveCaller(req);
    if (caller.error) return caller.error;
    const { db, callerId } = caller;

    const { error } = await (db as unknown as PetDb).rpc("pet_evolve", { p_user: callerId, p_pet: id });
    if (error) {
      const res = petRpcErrorResponse(error);
      if (res) return res;
      throw error;
    }

    const pet = await loadPetItem(db as unknown as PetDb, callerId, id);
    if (!pet) throw new Error("pet_evolve succeeded but pet not found");
    return json({ pet });
  } catch (e) {
    console.error("POST /api/pets/[id]/evolve failed:", e instanceof Error ? e.message : e);
    return json({ error: "ไม่สามารถวิวัฒนาการได้" }, 500);
  }
}
