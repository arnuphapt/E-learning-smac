-- Pet legendary tier: third tier above rare ("ตำนาน"). Five stage-1 species move common -> legendary.
-- Egg odds: legendary 3%, rare 15%, common 82%.
-- Written for Dice to apply manually (dev first). Do not run via CLI/MCP without confirmation.
--
-- Redefined from 20261206010000_pet_evolution.sql: pet_hatch (only the tier pick changes: stage = 1
-- only, idempotent, owner check, first pet becomes partner are kept).
-- New: pet_legendary_chance().
-- No other SQL switches on tier (pet_grant_*, price functions do not read it).
--
-- Fallback when the drawn tier has no active stage-1 species: next tier down, then any tier.

BEGIN;

-- ===========================================================================
-- 1. Tier CHECK + species
-- ===========================================================================

ALTER TABLE public.pet_species DROP CONSTRAINT pet_species_tier_check;
ALTER TABLE public.pet_species
  ADD CONSTRAINT pet_species_tier_check CHECK (tier IN ('common', 'rare', 'legendary'));

UPDATE public.pet_species SET tier = 'legendary'
WHERE id IN ('Dragon_Legend', 'Dragon_Azure', 'Tortoise_Black', 'Wolf_Frostwild_3D', 'Deer_Lily');

DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pet_species WHERE active AND stage = 1 AND tier = 'legendary') THEN
    RAISE EXCEPTION 'pet_legendary_tier: no active stage-1 legendary species';
  END IF;
END
$chk$;

-- ===========================================================================
-- 2. Constant
-- ===========================================================================

CREATE FUNCTION public.pet_legendary_chance()
RETURNS double precision
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT 0.03::double precision;
$fn$;

REVOKE ALL ON FUNCTION public.pet_legendary_chance() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pet_legendary_chance() TO service_role;

-- ===========================================================================
-- 3. pet_hatch: same body as 20261206010000, three-tier draw
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.pet_hatch(p_user text, p_pet uuid)
RETURNS TABLE (pet_id uuid, species_id text, tier text, is_partner boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
#variable_conflict use_column
DECLARE
  v_pet public.pets%ROWTYPE;
  v_tier text;
  v_species text;
  v_make_partner boolean;
  r double precision;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('pet:' || p_user, 0));

  SELECT * INTO v_pet
  FROM public.pets
  WHERE id = p_pet AND user_id = p_user
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_owner' USING ERRCODE = 'P0001';
  END IF;

  IF v_pet.hatched_at IS NULL THEN
    r := random();
    v_tier := CASE
      WHEN r < public.pet_legendary_chance() THEN 'legendary'
      WHEN r < public.pet_legendary_chance() + public.pet_rare_chance() THEN 'rare'
      ELSE 'common'
    END;

    -- Drawn tier first, then the tiers below it, then any tier.
    SELECT s.id INTO v_species
    FROM public.pet_species s
    WHERE s.active AND s.stage = 1
    ORDER BY
      CASE
        WHEN s.tier = v_tier THEN 0
        WHEN v_tier = 'legendary' AND s.tier = 'rare' THEN 1
        WHEN v_tier IN ('legendary', 'rare') AND s.tier = 'common' THEN 2
        ELSE 3
      END,
      random()
    LIMIT 1;

    IF v_species IS NULL THEN
      RAISE EXCEPTION 'no_species' USING ERRCODE = 'P0001';
    END IF;

    v_make_partner := NOT EXISTS (
      SELECT 1 FROM public.pets WHERE user_id = p_user AND is_partner IS TRUE
    );

    UPDATE public.pets
    SET species_id = v_species,
        hatched_at = now(),
        is_partner = v_make_partner
    WHERE id = p_pet;
  END IF;

  RETURN QUERY
  SELECT p.id, p.species_id, s.tier, p.is_partner
  FROM public.pets p
  JOIN public.pet_species s ON s.id = p.species_id
  WHERE p.id = p_pet;
END;
$fn$;

REVOKE ALL ON FUNCTION public.pet_hatch(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pet_hatch(text, uuid) TO service_role;

COMMIT;

-- ===========================================================================
-- Rollback (manual, run in a transaction; only valid while no pet owns a legendary species
-- that you are not willing to turn back to common):
--
--   BEGIN;
--   UPDATE public.pet_species SET tier = 'common' WHERE tier = 'legendary';
--   ALTER TABLE public.pet_species DROP CONSTRAINT pet_species_tier_check;
--   ALTER TABLE public.pet_species
--     ADD CONSTRAINT pet_species_tier_check CHECK (tier IN ('common', 'rare'));
--   DROP FUNCTION public.pet_legendary_chance();
--   -- then re-run the CREATE OR REPLACE FUNCTION public.pet_hatch from 20261206010000_pet_evolution.sql
--   COMMIT;
-- ===========================================================================
