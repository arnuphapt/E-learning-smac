import test from "node:test";
import assert from "node:assert/strict";
import { resolvePetAssetKey, petAssetUrl } from "../lib/pet-asset-path.ts";

test("resolvePetAssetKey accepts valid relative pet asset paths under pets/", () => {
  const cases = [
    [["pets", "Alpaca_Baby.glb"], "pets/Alpaca_Baby.glb"],
    [["pets", "egg.glb"], "pets/egg.glb"],
    [["pets", "thumbs", "Capibara.webp"], "pets/thumbs/Capibara.webp"],
    [["pets", "Cat_Doja_Grey.GLB"], "pets/Cat_Doja_Grey.GLB"],
  ];

  for (const [segments, expected] of cases) {
    const key = resolvePetAssetKey(segments);
    assert.equal(key, expected);
    assert.ok(key?.startsWith("pets/"));
  }
});

test("resolvePetAssetKey rejects traversal, outside pets/, bad slashes, empty segments, and disallowed extensions", () => {
  const invalid = [
    undefined,
    null,
    [],
    ["pets"],
    ["Alpaca_Baby.glb"],
    ["other", "Alpaca_Baby.glb"],
    ["lessons", "123", "file.glb"],
    ["pets", ""],
    ["pets", "", "Alpaca_Baby.glb"],
    ["pets", "..", "secret.glb"],
    ["..", "pets", "Alpaca_Baby.glb"],
    ["pets", "%2e%2e", "secret.glb"],
    ["pets", "%2E%2E", "secret.glb"],
    ["pets", "a..b.glb"],
    ["pets", "thumbs\\Capibara.webp"],
    ["/pets/Alpaca_Baby.glb"],
    ["pets/thumbs", "Capibara.webp"],
    ["pets", "no-extension"],
    ["pets", ".hidden"],
    ["pets", "bad.exe"],
    ["pets", "bad.js"],
    ["pets", "bad.png"],
    ["pets", "%ZZ.glb"],
  ];

  for (const segments of invalid) {
    assert.equal(resolvePetAssetKey(segments), null);
  }
});

test("petAssetUrl converts model_path to /pet-assets/... and rejects invalid paths", () => {
  assert.equal(petAssetUrl("pets/Capibara.glb"), "/pet-assets/pets/Capibara.glb");
  assert.equal(petAssetUrl("pets/egg.glb"), "/pet-assets/pets/egg.glb");
  assert.equal(petAssetUrl("pets/thumbs/Capibara.webp"), "/pet-assets/pets/thumbs/Capibara.webp");
  assert.equal(petAssetUrl("pets/../secret.glb"), "");
  assert.equal(petAssetUrl("other/Capibara.glb"), "");
  assert.equal(petAssetUrl(null), "");
});
