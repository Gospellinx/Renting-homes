-- =============================================================================
-- Security hardening (2026-12-04)
--
-- Run this whole file once in the Supabase SQL Editor. It is safe to re-run.
-- It REPLACES 20260513_fix_admin_user_permissions.sql: do not run that one.
--
-- What it fixes:
--   1. Admin rights came partly from user_metadata, which every user can edit
--      from the browser. Admin now comes ONLY from public.user_roles or the
--      server-only app_metadata.role.
--   2. Users could set profiles.user_type = 'admin' on themselves.
--   3. Anonymous visitors could read every profile (phone numbers), every
--      property (including pending/rejected, with owner contacts) and user_roles.
--   4. Owners could approve their own listings, or edit an approved listing
--      without it going back to review.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Who is an admin / who is trusted
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role::TEXT = 'admin'
    )
    -- app_metadata can only be written with the service role key, never by users.
    OR coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin';
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

-- True for the service role, the SQL editor and other server-side roles:
-- anything that is not an ordinary signed-in or anonymous API caller.
CREATE OR REPLACE FUNCTION public.is_trusted_caller()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SET search_path = public
AS $$
  SELECT current_user NOT IN ('authenticated', 'anon') OR public.is_admin();
$$;

-- Roles a user may pick for themselves. 'admin' is deliberately absent.
CREATE OR REPLACE FUNCTION public.is_self_service_user_type(_type TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT _type IS NULL OR _type IN (
    'user', 'agent', 'landlord', 'owner',
    -- older sign-up values still present on some accounts
    'property_owner', 'company', 'renter', 'buyer'
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. Remove every existing policy on the core tables, then recreate them.
--    (The live database had extra, unknown policies that leaked data.)
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('profiles', 'properties', 'user_roles')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END $$;

ALTER TABLE public.profiles   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Anonymous visitors get nothing from profiles or user_roles.
REVOKE ALL ON public.profiles   FROM anon;
REVOKE ALL ON public.user_roles FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles   TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_roles TO authenticated;

-- profiles -----------------------------------------------------------------
CREATE POLICY "profiles: owner reads own"
  ON public.profiles FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "profiles: owner inserts own"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "profiles: owner updates own"
  ON public.profiles FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "profiles: admin full access"
  ON public.profiles FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Other signed-in users only ever see the non-sensitive fields, through this view
-- (no phone, no email preferences).
CREATE OR REPLACE VIEW public.public_profiles
WITH (security_barrier = true)
AS
  SELECT user_id, full_name, avatar_url, bio, location, user_type
  FROM public.profiles;

REVOKE ALL ON public.public_profiles FROM anon;
GRANT SELECT ON public.public_profiles TO authenticated;

-- user_roles ---------------------------------------------------------------
CREATE POLICY "user_roles: user reads own"
  ON public.user_roles FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "user_roles: admin full access"
  ON public.user_roles FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- properties ---------------------------------------------------------------
CREATE POLICY "properties: anyone reads approved"
  ON public.properties FOR SELECT TO anon, authenticated
  USING (status = 'approved');

CREATE POLICY "properties: owner reads own"
  ON public.properties FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "properties: owner inserts own"
  ON public.properties FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "properties: owner updates own"
  ON public.properties FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "properties: owner deletes own"
  ON public.properties FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "properties: admin full access"
  ON public.properties FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

REVOKE INSERT, UPDATE, DELETE ON public.properties FROM anon;

-- ---------------------------------------------------------------------------
-- 3. Guards that hold even if a policy above is later loosened by mistake
-- ---------------------------------------------------------------------------

-- Nobody but an admin / the server can give an account the admin type,
-- or move a listing to another owner.
CREATE OR REPLACE FUNCTION public.guard_profile_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF public.is_trusted_caller() THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_self_service_user_type(NEW.user_type) THEN
    RAISE EXCEPTION 'You cannot set this account type yourself.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Profile owner cannot be changed.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_profile_changes ON public.profiles;
CREATE TRIGGER guard_profile_changes
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_changes();

-- Only admins decide a listing's status. Any owner edit sends it back to review,
-- so an approved listing cannot be swapped for different content afterwards.
CREATE OR REPLACE FUNCTION public.guard_property_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF public.is_trusted_caller() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending_review';
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Listing owner cannot be changed.' USING ERRCODE = '42501';
  END IF;

  -- Owners may archive (take down) their own listing; anything else goes to review.
  IF NEW.status = 'archived' AND OLD.status IS DISTINCT FROM 'archived' THEN
    RETURN NEW;
  END IF;

  NEW.status := 'pending_review';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_property_changes ON public.properties;
CREATE TRIGGER guard_property_changes
  BEFORE INSERT OR UPDATE ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.guard_property_changes();

-- New sign-ups cannot pick 'admin' through sign-up metadata.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  requested_type TEXT := NEW.raw_user_meta_data ->> 'user_type';
BEGIN
  INSERT INTO public.profiles (user_id, full_name, user_type)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data ->> 'full_name',
    CASE WHEN public.is_self_service_user_type(requested_type) THEN requested_type ELSE 'user' END
  )
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Clean up any account that already gave itself the admin type.
UPDATE public.profiles p
SET user_type = 'user'
WHERE p.user_type = 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = p.user_id AND r.role::TEXT = 'admin'
  );

-- ---------------------------------------------------------------------------
-- 4. Admin access to the other feature tables, where they exist.
--    (Several are not yet in the live database; they are skipped safely.)
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'verification_requests', 'ad_campaigns', 'ad_sets', 'ads',
    'property_reports', 'property_videos'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS "Admins can manage all" ON public.%I', t);
      EXECUTE format(
        'CREATE POLICY "Admins can manage all" ON public.%I FOR ALL TO authenticated
           USING (public.is_admin()) WITH CHECK (public.is_admin())', t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Storage: admins can review documents and remove images
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "Admins can view property documents" ON storage.objects;
CREATE POLICY "Admins can view property documents"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'property-documents' AND public.is_admin());

DROP POLICY IF EXISTS "Admins can delete property documents" ON storage.objects;
CREATE POLICY "Admins can delete property documents"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'property-documents' AND public.is_admin());

DROP POLICY IF EXISTS "Admins can delete property images" ON storage.objects;
CREATE POLICY "Admins can delete property images"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'property-images' AND public.is_admin());

NOTIFY pgrst, 'reload schema';
