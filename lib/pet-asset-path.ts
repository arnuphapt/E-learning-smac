export const PET_ASSET_EXTENSIONS = new Set(["glb", "webp"]);

/**
 * Validate and normalize `[...path]` route segments into an R2 key under `pets/`.
 * Returns `null` for any traversal, backslash, empty/absolute segment, non-`pets/` prefix,
 * or disallowed extension.
 */
export function resolvePetAssetKey(
  segments: readonly string[] | undefined | null,
): string | null {
  if (!Array.isArray(segments) || segments.length < 2) return null;

  const clean: string[] = [];
  for (const raw of segments) {
    if (typeof raw !== "string" || !raw) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (
      !decoded ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("..") ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return null;
    }
    clean.push(decoded);
  }

  if (clean[0] !== "pets") return null;

  const last = clean[clean.length - 1];
  const dot = last.lastIndexOf(".");
  if (dot <= 0) return null;
  const ext = last.slice(dot + 1).toLowerCase();
  if (!PET_ASSET_EXTENSIONS.has(ext)) return null;

  return clean.join("/");
}

/**
 * Turn an R2 `model_path` (e.g. `pets/Capibara.glb`) into the app URL `/pet-assets/pets/Capibara.glb`.
 */
export function petAssetUrl(modelPath: string | null | undefined): string {
  if (typeof modelPath !== "string" || !modelPath) return "";
  const trimmed = modelPath.replace(/^\/+/, "");
  const key = resolvePetAssetKey(trimmed.split("/"));
  return key ? `/pet-assets/${key}` : "";
}

export function formatPetDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("th-TH", { day: "numeric", month: "short" });
}
