// Pure evolution-line helpers (no imports so node --test can load it directly).
// A line is a chain of pet_species rows linked by evolves_to (stage 1 -> 2 -> 3).

export interface EvoSpecies {
  id: string;
  name: string;
  active: boolean;
  evolvesTo: string | null;
}

export interface LockedSpecies {
  id: string;
  /** Name of the stage-1 species of this line when the locked one can only come from evolving; else null (eggable). */
  evolveFrom: string | null;
}

function previousOf(species: EvoSpecies[]): Map<string, string> {
  const prev = new Map<string, string>();
  for (const s of species) if (s.evolvesTo) prev.set(s.evolvesTo, s.id);
  return prev;
}

/** Owned species plus every earlier stage of their lines ("found" in the collection). */
export function foundSpeciesIds(owned: Iterable<string>, species: EvoSpecies[]): Set<string> {
  const prev = previousOf(species);
  const found = new Set<string>();
  for (const id of owned) {
    let cur: string | undefined = id;
    while (cur && !found.has(cur)) {
      found.add(cur);
      cur = prev.get(cur);
    }
  }
  return found;
}

/** Active species not found yet; stage 2/3 ones carry the stage-1 name for the "evolve from" hint. */
export function lockedSpecies(found: Set<string>, species: EvoSpecies[]): LockedSpecies[] {
  const prev = previousOf(species);
  const byId = new Map(species.map((s) => [s.id, s]));
  const out: LockedSpecies[] = [];
  for (const s of species) {
    if (!s.active || found.has(s.id)) continue;
    let root = s.id;
    const seen = new Set([root]);
    while (prev.has(root) && !seen.has(prev.get(root)!)) {
      root = prev.get(root)!;
      seen.add(root);
    }
    out.push({ id: s.id, evolveFrom: root === s.id ? null : (byId.get(root)?.name ?? null) });
  }
  return out;
}
