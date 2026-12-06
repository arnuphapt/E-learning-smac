import test from "node:test";
import assert from "node:assert/strict";
import { foundSpeciesIds, lockedSpecies } from "../lib/pet-evolution.ts";

const sp = (id, evolvesTo = null, active = true) => ({ id, name: id.toUpperCase(), active, evolvesTo });
const species = [sp("a1", "a2"), sp("a2", "a3"), sp("a3"), sp("b1", "b2"), sp("b2"), sp("solo")];

test("foundSpeciesIds counts every earlier stage of an owned pet", () => {
  assert.deepEqual([...foundSpeciesIds(["a3"], species)].sort(), ["a1", "a2", "a3"]);
  assert.deepEqual([...foundSpeciesIds(["a1"], species)], ["a1"]);
  assert.deepEqual([...foundSpeciesIds(["solo", "b2"], species)].sort(), ["b1", "b2", "solo"]);
  assert.equal(foundSpeciesIds([], species).size, 0);
});

test("lockedSpecies hints stage-1 name for evolve-only species, null for eggable ones", () => {
  const locked = lockedSpecies(foundSpeciesIds(["a1"], species), species);
  assert.deepEqual(locked, [
    { id: "a2", evolveFrom: "A1" },
    { id: "a3", evolveFrom: "A1" },
    { id: "b1", evolveFrom: null },
    { id: "b2", evolveFrom: "B1" },
    { id: "solo", evolveFrom: null },
  ]);
});

test("lockedSpecies skips inactive species and found ones", () => {
  const list = [sp("x1", "x2"), sp("x2", null, false)];
  assert.deepEqual(lockedSpecies(new Set(["x1"]), list), []);
});
