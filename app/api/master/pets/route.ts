import { type NextRequest } from "next/server";
import { getLiveCaller, json, readLiveRows } from "@/lib/live-server";
import { petAssetUrl } from "@/lib/pet-asset-path";
import type { PetDb, PetTier } from "@/lib/pets";
import { PERMISSIONS } from "@/lib/rbac";

export interface PetCatalogItem {
  id: string;
  name: string;
  tier: PetTier;
  active: boolean;
  stage: number;
  /** Stage 1 comes out of eggs; stage 2+ only by evolving. */
  fromEgg: boolean;
  modelUrl: string;
  thumbUrl: string;
  /** Distinct students who own a hatched pet of this species. */
  hatchedCount: number;
}

export interface PetCatalog {
  species: PetCatalogItem[];
}

interface SpeciesRow {
  id: string;
  name: string;
  model_path: string;
  tier: PetTier;
  active: boolean;
  stage: number;
}

export async function GET(req: NextRequest) {
  try {
    const caller = await getLiveCaller(req);
    if (caller.error) return caller.error;

    // Fresh from the DB (not the JWT), same source the login flow uses for session permissions.
    const roleIds = (caller.dbUser.role ?? "").split(",").map((r) => r.trim()).filter(Boolean);
    const { data: roles, error: rErr } = await caller.db.from("roles").select("permissions").in("id", roleIds);
    if (rErr) throw rErr;
    const allowed = (roles ?? []).some(
      (r) => Array.isArray(r.permissions) && r.permissions.includes(PERMISSIONS.MASTER_MANAGE),
    );
    if (!allowed) return json({ error: "Forbidden" }, 403);

    const db = caller.db as unknown as PetDb;
    const [speciesRes, petsRes] = await Promise.all([
      db.from("pet_species").select("id, name, model_path, tier, active, stage").order("sort").order("id"),
      readLiveRows<{ id: string; species_id: string; user_id: string }>(() =>
        db.from("pets").select("id, species_id, user_id").not("hatched_at", "is", null).order("id"),
      ),
    ]);
    if (speciesRes.error) throw speciesRes.error;
    if (petsRes.error) throw petsRes.error;

    const owners = new Map<string, Set<string>>();
    for (const p of petsRes.data ?? []) {
      const set = owners.get(p.species_id) ?? new Set<string>();
      set.add(p.user_id);
      owners.set(p.species_id, set);
    }

    const species: PetCatalogItem[] = (speciesRes.data as SpeciesRow[]).map((s) => ({
      id: s.id,
      name: s.name,
      tier: s.tier,
      active: s.active,
      stage: s.stage,
      fromEgg: s.stage === 1,
      modelUrl: petAssetUrl(s.model_path),
      thumbUrl: petAssetUrl(`pets/thumbs/${s.id}.webp`),
      hatchedCount: owners.get(s.id)?.size ?? 0,
    }));
    return json({ species } satisfies PetCatalog);
  } catch (e) {
    console.error("GET /api/master/pets failed:", e instanceof Error ? e.message : e);
    return json({ error: "ไม่สามารถโหลดสารบัญสัตว์ได้" }, 500);
  }
}
