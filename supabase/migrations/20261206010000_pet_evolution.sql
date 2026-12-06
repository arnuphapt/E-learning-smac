-- Pet evolution: species lines (stage + evolves_to), only stage 1 comes out of an egg, higher stages
-- are bought with wallet points via pet_evolve (the same pets row changes species, stays partner).
-- Written for Dice to apply manually (dev first). Do not run via CLI/MCP without confirmation.
--
-- Redefined from 20261205000000_pet_system.sql: pet_hatch (egg draw restricted to stage = 1).
-- New: pet_evolve_price(stage), pet_evolve(p_user, p_pet).
--
-- Error codes added (SQLSTATE P0001, API maps them in petRpcErrorResponse):
--   max_stage            pet_evolve: the pet's species has no evolves_to
--   (reused) not_owner / not_hatched / insufficient_points (DETAIL = points still missing)
--
-- Adding a stage later = INSERT the species row (stage = n+1), then UPDATE the previous stage's
-- evolves_to. The collection "found" set is derived from the line, so no history table is needed.

BEGIN;

-- ===========================================================================
-- 1. Columns + evolution lines
-- ===========================================================================

ALTER TABLE public.pet_species
  ADD COLUMN stage      smallint NOT NULL DEFAULT 1 CHECK (stage >= 1),
  ADD COLUMN evolves_to text REFERENCES public.pet_species(id) CHECK (evolves_to IS DISTINCT FROM id);

-- Stage 2 / 3 members (everything else stays stage 1, standalone and eggable).
UPDATE public.pet_species SET stage = 2
WHERE id IN ('Foxspirit_Six', 'Newt_Pink', 'Deer_Solaris', 'Wolf_Claw', 'Bird_Garlic',
             'Shrimp_Dragon', 'Rhinoceros_Armor', 'Frog_Prince');
UPDATE public.pet_species SET stage = 3
WHERE id IN ('Foxspirit_Nine', 'Newt_Dragon', 'Deer_Rainbow');

UPDATE public.pet_species s SET evolves_to = l.to_id
FROM (VALUES
  ('Foxspirit_Three',  'Foxspirit_Six'),
  ('Foxspirit_Six',    'Foxspirit_Nine'),
  ('Newt_Baby',        'Newt_Pink'),
  ('Newt_Pink',        'Newt_Dragon'),
  ('Deer_Gloria',      'Deer_Solaris'),
  ('Deer_Solaris',     'Deer_Rainbow'),
  ('Werewolf_Baby',    'Wolf_Claw'),
  ('Bird_DwarfGarlic', 'Bird_Garlic'),
  ('Shrimp_Xiatou',    'Shrimp_Dragon'),
  ('Rhinoceros_Xixi',  'Rhinoceros_Armor'),
  ('Tadpole_Bubble',   'Frog_Prince')
) AS l(from_id, to_id)
WHERE s.id = l.from_id;

-- ===========================================================================
-- 2. Price: points to evolve OUT OF the given stage (1 -> 2, 2 -> 3)
-- ===========================================================================

CREATE FUNCTION public.pet_evolve_price(p_stage smallint)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT CASE p_stage WHEN 1 THEN 300 WHEN 2 THEN 500 ELSE 0 END;
$fn$;

REVOKE ALL ON FUNCTION public.pet_evolve_price(smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pet_evolve_price(smallint) TO service_role;

-- ===========================================================================
-- 3. pet_hatch: same body as 20261205000000, draw limited to stage = 1
-- ===========================================================================

DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pet_species WHERE active AND stage = 1 AND tier = 'rare') THEN
    RAISE EXCEPTION 'pet_evolution: no active stage-1 rare species, egg draw would lose its rare tier';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pet_species WHERE active AND stage = 1 AND tier = 'common') THEN
    RAISE EXCEPTION 'pet_evolution: no active stage-1 common species';
  END IF;
END
$chk$;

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
    v_tier := CASE WHEN random() < public.pet_rare_chance() THEN 'rare' ELSE 'common' END;

    FOR i IN 1..2 LOOP
      SELECT s.id INTO v_species
      FROM public.pet_species s
      WHERE s.active AND s.stage = 1 AND s.tier = v_tier
      ORDER BY random()
      LIMIT 1;
      EXIT WHEN v_species IS NOT NULL;
      v_tier := CASE WHEN v_tier = 'rare' THEN 'common' ELSE 'rare' END;
    END LOOP;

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

-- ===========================================================================
-- 4. pet_evolve: owner + hatched + species has evolves_to; pays pet_evolve_price(stage) from the
-- wallet and turns the pets row into the next species (is_partner / hatched_at untouched).
-- Returns the new species id.
-- ===========================================================================

CREATE FUNCTION public.pet_evolve(p_user text, p_pet uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_hatched_at timestamptz;
  v_species text;
  v_next text;
  v_stage smallint;
  v_price integer;
  v_balance integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('pet:' || p_user, 0));

  SELECT hatched_at, species_id INTO v_hatched_at, v_species
  FROM public.pets
  WHERE id = p_pet AND user_id = p_user
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_owner' USING ERRCODE = 'P0001';
  END IF;
  IF v_hatched_at IS NULL THEN
    RAISE EXCEPTION 'not_hatched' USING ERRCODE = 'P0001';
  END IF;

  SELECT s.evolves_to, s.stage INTO v_next, v_stage
  FROM public.pet_species s
  WHERE s.id = v_species;

  IF v_next IS NULL THEN
    RAISE EXCEPTION 'max_stage' USING ERRCODE = 'P0001';
  END IF;

  v_price := public.pet_evolve_price(v_stage);

  SELECT balance INTO v_balance
  FROM public.pet_wallets
  WHERE user_id = p_user
  FOR UPDATE;

  IF NOT FOUND OR v_balance < v_price THEN
    RAISE EXCEPTION 'insufficient_points' USING ERRCODE = 'P0001',
      DETAIL = (v_price - COALESCE(v_balance, 0))::text;
  END IF;

  UPDATE public.pet_wallets
  SET balance = balance - v_price,
      updated_at = now()
  WHERE user_id = p_user;

  UPDATE public.pets SET species_id = v_next WHERE id = p_pet;

  RETURN v_next;
END;
$fn$;

REVOKE ALL ON FUNCTION
  public.pet_hatch(text, uuid),
  public.pet_evolve(text, uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.pet_hatch(text, uuid),
  public.pet_evolve(text, uuid)
TO service_role;

COMMIT;
