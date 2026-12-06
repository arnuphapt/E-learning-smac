import type { SupabaseClient } from "@supabase/supabase-js";
import { json, readLiveRows } from "@/lib/live-server";
import { petAssetUrl } from "@/lib/pet-asset-path";
import { foundSpeciesIds, lockedSpecies, type LockedSpecies } from "@/lib/pet-evolution";

export type PetTier = "common" | "rare" | "legendary";

export interface PetEvolution {
  toId: string;
  toName: string;
  toModelUrl: string;
  toThumbUrl: string;
  /** Wallet points to evolve (pet_evolve_price). */
  price: number;
}

export interface PetItem {
  id: string;
  speciesId: string;
  name: string;
  tier: PetTier;
  stage: number;
  /** Next stage of this pet; null = max stage. Only set by loadPetMe (undefined elsewhere). */
  evolution?: PetEvolution | null;
  modelUrl: string;
  thumbUrl: string;
  hatchedAt: string;
  isPartner: boolean;
}

export type PetPartner = Omit<PetItem, "hatchedAt" | "isPartner">;

export interface PetMe {
  balance: number;
  eggPrice: number;
  egg: { id: string } | null;
  partner: PetPartner | null;
  pets: PetItem[];
  /** Active species not found yet (owned or an earlier stage of an owned pet). */
  locked: LockedSpecies[];
  lastGrant: { sessionId: string; points: number; grantedAt: string } | null;
}

// Mirrors pet_egg_price() in 20261205000000_pet_system.sql.
export const PET_EGG_PRICE = 200;

// pet_* tables are not in lib/database.types.ts yet, so use an untyped client.
export type PetDb = SupabaseClient;

interface SpeciesRow {
  id: string;
  name: string;
  model_path: string;
  tier: PetTier;
  active: boolean;
  stage: number;
  evolves_to: string | null;
}

interface PetRow {
  id: string;
  species_id: string | null;
  hatched_at: string | null;
  is_partner: boolean;
}

const SPECIES_COLUMNS = "id, name, model_path, tier, active, stage, evolves_to";
const PET_COLUMNS = "id, species_id, hatched_at, is_partner";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

function toItem(row: PetRow, species: SpeciesRow): PetItem {
  return {
    id: row.id,
    speciesId: species.id,
    name: species.name,
    tier: species.tier,
    stage: species.stage,
    modelUrl: petAssetUrl(species.model_path),
    thumbUrl: petAssetUrl(`pets/thumbs/${species.id}.webp`),
    hatchedAt: row.hatched_at ?? "",
    isPartner: row.is_partner,
  };
}

export function toPartner({ hatchedAt: _h, isPartner: _p, ...rest }: PetItem): PetPartner {
  void _h;
  void _p;
  return rest;
}

/** One hatched pet of this user in the `pets[]` item shape, or null if not found / still an egg. */
export async function loadPetItem(db: PetDb, userId: string, petId: string): Promise<PetItem | null> {
  const { data: row, error } = await db
    .from("pets")
    .select(PET_COLUMNS)
    .eq("id", petId)
    .eq("user_id", userId)
    .maybeSingle<PetRow>();
  if (error) throw error;
  if (!row?.species_id || !row.hatched_at) return null;
  const { data: species, error: sErr } = await db
    .from("pet_species")
    .select(SPECIES_COLUMNS)
    .eq("id", row.species_id)
    .maybeSingle<SpeciesRow>();
  if (sErr) throw sErr;
  return species ? toItem(row, species) : null;
}

export async function loadPetMe(
  db: PetDb,
  userId: string,
  sessionId?: string | null,
): Promise<PetMe> {
  const grantQuery = isUuid(sessionId)
    ? db
        .from("pet_point_grants")
        .select("session_id, points, granted_at")
        .eq("user_id", userId)
        .eq("session_id", sessionId)
        .maybeSingle<{ session_id: string; points: number; granted_at: string }>()
    : db
        .from("pet_point_grants")
        .select("session_id, points, granted_at")
        .eq("user_id", userId)
        .order("granted_at", { ascending: false })
        .limit(1)
        .maybeSingle<{ session_id: string; points: number; granted_at: string }>();

  const [petsRes, speciesRes, walletRes, grantRes, priceRes] = await Promise.all([
    readLiveRows<PetRow>(() =>
      db
        .from("pets")
        .select(`${PET_COLUMNS}, created_at`)
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false }),
    ),
    db.from("pet_species").select(SPECIES_COLUMNS),
    db.from("pet_wallets").select("balance").eq("user_id", userId).maybeSingle<{ balance: number }>(),
    grantQuery,
    db.rpc("pet_egg_price"),
  ]);
  if (petsRes.error) throw petsRes.error;
  if (speciesRes.error) throw speciesRes.error;
  if (walletRes.error) throw walletRes.error;
  if (grantRes.error) throw grantRes.error;
  if (priceRes.error) throw priceRes.error;

  const species = new Map((speciesRes.data as SpeciesRow[]).map((s) => [s.id, s]));
  const rows = petsRes.data ?? [];

  const egg = rows.find((r) => r.hatched_at === null);
  const pets: PetItem[] = [];
  for (const row of rows) {
    const sp = row.species_id ? species.get(row.species_id) : undefined;
    if (row.hatched_at && sp) pets.push(toItem(row, sp));
  }

  const speciesList = [...species.values()];
  const found = foundSpeciesIds(
    pets.map((p) => p.speciesId),
    speciesList.map((s) => ({ id: s.id, name: s.name, active: s.active, evolvesTo: s.evolves_to })),
  );
  const locked = lockedSpecies(
    found,
    speciesList.map((s) => ({ id: s.id, name: s.name, active: s.active, evolvesTo: s.evolves_to })),
  );

  // Evolution price per stage (pet_evolve_price), only for stages an owned pet can leave.
  const stages = [...new Set(pets.flatMap((p) => (species.get(p.speciesId)?.evolves_to ? [p.stage] : [])))];
  const prices = new Map<number, number>();
  await Promise.all(
    stages.map(async (stage) => {
      const { data, error } = await db.rpc("pet_evolve_price", { p_stage: stage });
      if (error) throw error;
      prices.set(stage, Number(data));
    }),
  );
  for (const pet of pets) {
    const next = species.get(species.get(pet.speciesId)?.evolves_to ?? "");
    pet.evolution = next
      ? {
          toId: next.id,
          toName: next.name,
          toModelUrl: petAssetUrl(next.model_path),
          toThumbUrl: petAssetUrl(`pets/thumbs/${next.id}.webp`),
          price: prices.get(pet.stage) ?? 0,
        }
      : null;
  }
  const partnerItem = pets.find((p) => p.isPartner);

  const g = grantRes.data;
  const eggPrice = typeof priceRes.data === "number" ? priceRes.data : PET_EGG_PRICE;
  return {
    balance: walletRes.data?.balance ?? 0,
    eggPrice,
    egg: egg ? { id: egg.id } : null,
    partner: partnerItem ? toPartner(partnerItem) : null,
    pets,
    locked,
    lastGrant: g ? { sessionId: g.session_id, points: g.points, grantedAt: g.granted_at } : null,
  };
}

/** Translate a pet_* RPC error (stable message codes) into a Thai JSON response; null = unknown error. */
export function petRpcErrorResponse(error: { message?: string; details?: string | null }) {
  switch (error.message) {
    case "egg_pending":
      return json({ error: "ฟักไข่ใบนี้ก่อน แล้วค่อยสุ่มใบต่อไป" }, 409);
    case "insufficient_points": {
      const n = Number.parseInt(error.details ?? "", 10);
      return json({ error: Number.isFinite(n) ? `ขาดอีก ${n} แต้ม` : "แต้มไม่พอ" }, 409);
    }
    case "not_owner":
      return json({ error: "ไม่พบสัตว์ตัวนี้" }, 404);
    case "max_stage":
      return json({ error: "สัตว์ตัวนี้วิวัฒนาการถึงขั้นสูงสุดแล้ว" }, 409);
    case "not_hatched":
      return json({ error: "ต้องฟักไข่ก่อน" }, 409);
    default:
      return null;
  }
}
