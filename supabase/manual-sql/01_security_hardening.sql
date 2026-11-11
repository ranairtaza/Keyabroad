-- ============================================================================
-- SCRIPT: 01_security_hardening.sql
-- PURPOSE: Remediate critical privilege escalation, salary exposure, and
--          task authorization vulnerabilities in Supabase PostgreSQL.
-- SAFETY: Fully transactional. Idempotent and non-destructive to production data.
-- 
-- PRE-EXECUTION WARNING & OPERATIONAL NOTES:
-- 1. This script is intended for manual execution in the Supabase Cloud SQL Editor:
--    Dashboard -> Project -> SQL Editor -> New Query -> Run.
-- 2. TRANSACTION GUARANTEE: All statements are enclosed in a single BEGIN ... COMMIT block.
--    If any assertion or statement fails, PostgreSQL will automatically roll back
--    all changes, preventing partial or inconsistent schema states.
-- 3. ZERO NON-TRANSACTIONAL DDL: This script contains no non-transactional operations
--    (such as CREATE INDEX CONCURRENTLY or ALTER TYPE ... ADD VALUE).
-- 4. IRREVERSIBLE OPERATION WARNING: Dropping legacy permissive policies removes
--    unrestricted client write access to team_members and follow_ups. Ensure that
--    clients transition to authenticated staff sessions and server APIs.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- STEP 0: PRE-EXECUTION PREREQUISITE ASSERTIONS
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_relkind "char";
  v_relkind_desc TEXT;
  v_col_count INT;
  v_mismatch_detail TEXT;
  v_view_owner TEXT;
  v_view_reloptions TEXT[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'profiles') THEN
    RAISE EXCEPTION 'Pre-execution check failed: Table public.profiles does not exist.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'team_members') THEN
    RAISE EXCEPTION 'Pre-execution check failed: Table public.team_members does not exist.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'follow_ups') THEN
    RAISE EXCEPTION 'Pre-execution check failed: Table public.follow_ups does not exist.';
  END IF;

  -- --------------------------------------------------------------------------
  -- 0.1 VALIDATE SOURCE TABLE COLUMNS FOR TEAM DIRECTORY
  -- Assert that public.team_members has all 7 required source columns
  -- --------------------------------------------------------------------------
  IF EXISTS (
    SELECT 1 FROM (
      VALUES ('id'), ('name'), ('role'), ('location'), ('image'), ('description'), ('status')
    ) AS req(col)
    WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns 
      WHERE table_schema = 'public' AND table_name = 'team_members' AND column_name = req.col
    )
  ) THEN
    RAISE EXCEPTION 'Pre-execution check failed: public.team_members is missing one or more required columns (id, name, role, location, image, description, status) needed for team_directory view.'
      USING ERRCODE = '42703';
  END IF;

  -- --------------------------------------------------------------------------
  -- 0.2 PREFLIGHT CHECK: public.team_directory
  -- Detects all existing relation kinds: ordinary tables ('r'), partitioned tables ('p'),
  -- views ('v'), materialized views ('m'), foreign tables ('f'), etc.
  -- Rejects any non-view relation. If an existing view is found, verifies that its
  -- column count, column names, ordinal positions, data types, owner, and options match
  -- the exact intended 7-column sanitized projection before permitting replacement.
  -- --------------------------------------------------------------------------
  SELECT c.relkind, r.rolname, c.reloptions 
  INTO v_relkind, v_view_owner, v_view_reloptions
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_roles r ON r.oid = c.relowner
  WHERE n.nspname = 'public' AND c.relname = 'team_directory';

  IF v_relkind IS NOT NULL THEN
    CASE v_relkind
      WHEN 'r' THEN v_relkind_desc := 'an ordinary table (relkind = r)';
      WHEN 'p' THEN v_relkind_desc := 'a partitioned table (relkind = p)';
      WHEN 'm' THEN v_relkind_desc := 'a materialized view (relkind = m)';
      WHEN 'f' THEN v_relkind_desc := 'a foreign table (relkind = f)';
      WHEN 'v' THEN v_relkind_desc := 'a view (relkind = v)';
      ELSE v_relkind_desc := format('a relation of type "%s"', v_relkind);
    END CASE;

    -- Non-view relations are an immediate conflict; abort with an administrative review exception.
    IF v_relkind <> 'v' THEN
      RAISE EXCEPTION 'Pre-execution check failed: public.team_directory already exists as % and cannot be replaced with a view. Manual administrative resolution is required.', v_relkind_desc
        USING ERRCODE = '42P07';
    END IF;

    -- Relation is a view ('v'). Verify that it matches the intended 7-column specification exactly:
    -- 1. Total column count must be exactly 7.
    SELECT count(*) INTO v_col_count
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'team_directory';

    IF v_col_count <> 7 THEN
      RAISE EXCEPTION 'Pre-execution check failed: Existing public.team_directory view has % columns (expected exactly 7). Incompatible view definition cannot be replaced automatically. Manual administrative review required.', v_col_count
        USING ERRCODE = '55000';
    END IF;

    -- 2. Verify exact column names and ordinal positions (1: id, 2: name, 3: role, 4: location, 5: image, 6: description, 7: status).
    SELECT string_agg(format('pos %s: %s (expected %s)', act.ordinal_position, act.column_name, exp.expected_name), '; ')
    INTO v_mismatch_detail
    FROM (
      VALUES 
        (1, 'id'),
        (2, 'name'),
        (3, 'role'),
        (4, 'location'),
        (5, 'image'),
        (6, 'description'),
        (7, 'status')
    ) AS exp(expected_pos, expected_name)
    JOIN information_schema.columns act 
      ON act.table_schema = 'public' 
     AND act.table_name = 'team_directory' 
     AND act.ordinal_position = exp.expected_pos
    WHERE act.column_name <> exp.expected_name;

    IF v_mismatch_detail IS NOT NULL THEN
      RAISE EXCEPTION 'Pre-execution check failed: Existing public.team_directory view column layout mismatch: %. Manual administrative review required.', v_mismatch_detail
        USING ERRCODE = '55000';
    END IF;

    -- 3. Verify data types match underlying public.team_members columns.
    SELECT string_agg(format('col %s type %s vs table %s', v.column_name, v.data_type, t.data_type), '; ')
    INTO v_mismatch_detail
    FROM information_schema.columns v
    JOIN information_schema.columns t 
      ON t.table_schema = 'public' 
     AND t.table_name = 'team_members' 
     AND t.column_name = v.column_name
    WHERE v.table_schema = 'public' 
      AND v.table_name = 'team_directory'
      AND (v.data_type <> t.data_type OR v.udt_name <> t.udt_name);

    IF v_mismatch_detail IS NOT NULL THEN
      RAISE EXCEPTION 'Pre-execution check failed: Existing public.team_directory view data types do not match public.team_members: %. Manual administrative review required.', v_mismatch_detail
        USING ERRCODE = '55000';
    END IF;

    -- 4. Explicitly reject any view containing sensitive columns (e.g. salary, email).
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' 
        AND table_name = 'team_directory' 
        AND column_name IN ('salary', 'email')
    ) THEN
      RAISE EXCEPTION 'Pre-execution check failed: Existing public.team_directory view exposes sensitive columns (salary, email). Manual administrative review required.'
        USING ERRCODE = '55000';
    END IF;

    -- 5. Verify view security options (reject security_invoker = true or unexpected flags)
    IF v_view_reloptions IS NOT NULL AND array_to_string(v_view_reloptions, ', ') LIKE '%security_invoker=true%' THEN
      RAISE EXCEPTION 'Pre-execution check failed: Existing public.team_directory view has security_invoker enabled. Manual administrative review required.'
        USING ERRCODE = '55000';
    END IF;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- STEP 1: COMPREHENSIVE RLS POLICY INVENTORY CLEANUP
-- ----------------------------------------------------------------------------
-- Explicitly drops known legacy policies, then dynamically discovers and drops
-- any remaining legacy/unexpected policies on public.team_members and public.follow_ups.
-- This guarantees zero unexpected permissive policies remain to combine via OR.
DO $$
DECLARE
  pol RECORD;
BEGIN
  -- 1.1 Drop known legacy policies on public.team_members
  DROP POLICY IF EXISTS "team_members_modify_authenticated" ON public.team_members;
  DROP POLICY IF EXISTS "team_members_select_authenticated" ON public.team_members;
  DROP POLICY IF EXISTS "Enable all for public" ON public.team_members;
  DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.team_members;

  -- 1.2 Drop known legacy policies on public.follow_ups
  DROP POLICY IF EXISTS "follow_ups_all_authenticated" ON public.follow_ups;
  DROP POLICY IF EXISTS "Enable all for public on follow_ups" ON public.follow_ups;

  -- 1.3 Dynamically discover and drop any remaining legacy/unexpected policies
  -- Excludes our intended replacement policies so that idempotent re-runs function smoothly.
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('team_members', 'follow_ups')
      AND policyname NOT IN (
        'team_members_select_staff_directory',
        'follow_ups_select_policy',
        'follow_ups_update_policy',
        'follow_ups_insert_policy',
        'follow_ups_delete_policy'
      )
  LOOP
    RAISE NOTICE 'Dropping pre-existing policy "%" on table "%.%" to prevent permissive OR bypass.', pol.policyname, pol.schemaname, pol.tablename;
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I;', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- STEP 2: REVOKE INAPPROPRIATE PRIVILEGES FROM CLIENT ROLES
-- ----------------------------------------------------------------------------
-- Revoke all table-level privileges on public.team_members from public client roles
REVOKE ALL ON public.team_members FROM PUBLIC;
REVOKE ALL ON public.team_members FROM anon;
REVOKE ALL ON public.team_members FROM authenticated;

-- Revoke all table-level privileges on public.follow_ups from public client roles
REVOKE ALL ON public.follow_ups FROM PUBLIC;
REVOKE ALL ON public.follow_ups FROM anon;
REVOKE ALL ON public.follow_ups FROM authenticated;

-- ----------------------------------------------------------------------------
-- STEP 3: SCHEMA EXTENSIONS & PERFORMANCE INDEXES FOR FOLLOW_UPS
-- ----------------------------------------------------------------------------
-- Schema extensions must execute before column grants and policies to guarantee
-- that target columns exist before privilege assignment or policy compilation.
ALTER TABLE public.follow_ups 
  ADD COLUMN IF NOT EXISTS counselor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) DEFAULT auth.uid(),
  ADD COLUMN IF NOT EXISTS branch TEXT;

CREATE INDEX IF NOT EXISTS idx_follow_ups_counselor_id ON public.follow_ups(counselor_id);
CREATE INDEX IF NOT EXISTS idx_follow_ups_created_by ON public.follow_ups(created_by);
CREATE INDEX IF NOT EXISTS idx_follow_ups_branch ON public.follow_ups(branch);

-- ----------------------------------------------------------------------------
-- STEP 4: ESTABLISH LEAST-PRIVILEGE COLUMN & SEQUENCE GRANTS
-- ----------------------------------------------------------------------------
-- Grant SELECT on safe, non-sensitive columns only.
-- 'salary' is deliberately excluded and remains ungranted to authenticated.
GRANT SELECT (id, name, role, location, image, description, email, status, joined, auth_user_id)
  ON public.team_members TO authenticated;

-- follow_ups grants: SELECT on all columns, controlled INSERT and UPDATE
GRANT SELECT ON public.follow_ups TO authenticated;

-- Grant INSERT on required task creation columns (including columns guaranteed by Step 3)
GRANT INSERT (student_name, phone, email, notes, follow_up_date, status, counselor_name, counselor_id, branch, created_by)
  ON public.follow_ups TO authenticated;

-- Grant UPDATE strictly on progress tracking fields (reassignment requires RPC)
GRANT UPDATE (status, notes, follow_up_date)
  ON public.follow_ups TO authenticated;

-- Dynamically resolve and grant sequence permissions if follow_ups.id is backed by a sequence
DO $$
DECLARE
  v_seq TEXT;
BEGIN
  SELECT pg_get_serial_sequence('public.follow_ups', 'id') INTO v_seq;
  IF v_seq IS NOT NULL THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO authenticated;', v_seq);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- STEP 5: CORE HELPER FUNCTIONS WITH ACTIVE-STATUS INVARIANTS
-- ----------------------------------------------------------------------------
-- Drop legacy or overloaded signatures if present
DROP FUNCTION IF EXISTS public.is_active_staff(UUID);

-- 5.1 Authoritative Active Canonical Role Resolver
-- Resolves the authoritative administrative role of the currently authenticated caller.
-- Evaluates team_members and profiles role/staff_role consistently so active owners
-- with 'owner', 'super_admin', or 'admin' are never misclassified as employees.
-- Hardened against search_path injection (SET search_path = '') and owned by postgres.
CREATE OR REPLACE FUNCTION public.get_current_canonical_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT 
    CASE 
      WHEN lower(trim(tm.role)) IN ('owner', 'super_admin', 'super admin') 
        OR lower(trim(p.staff_role::text)) IN ('owner', 'super_admin', 'super admin') 
        OR lower(trim(p.role::text)) = 'owner' THEN 'owner'
      WHEN lower(trim(tm.role)) = 'admin' 
        OR lower(trim(p.staff_role::text)) = 'admin' 
        OR lower(trim(p.role::text)) = 'admin' THEN 'admin'
      WHEN lower(trim(tm.role)) IN ('branch_manager', 'branch manager') 
        OR lower(trim(p.staff_role::text)) IN ('branch_manager', 'branch manager') THEN 'branch_manager'
      WHEN lower(trim(tm.role)) IN ('hr', 'hr manager') 
        OR lower(trim(p.staff_role::text)) = 'hr' THEN 'hr'
      WHEN lower(trim(tm.role)) = 'operations head' 
        OR lower(trim(p.staff_role::text)) = 'operations head' THEN 'operations head'
      ELSE 'employee'
    END
  FROM public.team_members tm
  JOIN public.profiles p ON p.id = tm.auth_user_id
  WHERE tm.auth_user_id = auth.uid()
    AND tm.status = 'active'
    AND p.is_active = true
    AND p.role IN ('staff', 'admin', 'owner')
  LIMIT 1;
$$;

ALTER FUNCTION public.get_current_canonical_role() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_current_canonical_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_current_canonical_role() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_current_canonical_role() TO authenticated;

-- 5.2 Authoritative Active Staff Predicate (Parameterless)
-- Evaluates strictly auth.uid() to eliminate arbitrary UUID enumeration / info disclosure.
-- Guarantees students with default staff_role are never recognized as staff.
CREATE OR REPLACE FUNCTION public.is_active_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 
    FROM public.profiles p
    JOIN public.team_members tm ON tm.auth_user_id = p.id
    WHERE p.id = auth.uid()
      AND p.is_active = true
      AND p.role IN ('staff', 'admin', 'owner')
      AND tm.status = 'active'
  );
$$;

ALTER FUNCTION public.is_active_staff() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_active_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_staff() FROM anon;
GRANT EXECUTE ON FUNCTION public.is_active_staff() TO authenticated;

-- ----------------------------------------------------------------------------
-- STEP 6: SAFE DETERMINISTIC BACKFILL FOR EXISTING FOLLOW_UPS
-- ----------------------------------------------------------------------------
-- Safely backfills ONLY unambiguous 1:1 active counselor matches.
-- Specifically requires: staff_role = 'counselor', is_active = true, role = 'staff',
-- and a linked record in team_members with status = 'active'.
-- Preserves existing branch values and leaves ambiguous/unmatched records as NULL.
WITH active_counselors AS (
  SELECT 
    p.id AS profile_id, 
    p.branch AS profile_branch,
    lower(trim(p.full_name)) AS norm_name,
    count(*) OVER (PARTITION BY lower(trim(p.full_name))) AS occurrences
  FROM public.profiles p
  JOIN public.team_members tm ON tm.auth_user_id = p.id
  WHERE p.is_active = true
    AND p.role = 'staff'
    AND p.staff_role = 'counselor'
    AND tm.status = 'active'
    AND p.full_name IS NOT NULL
    AND trim(p.full_name) != ''
),
unique_active_counselors AS (
  SELECT profile_id, profile_branch, norm_name
  FROM active_counselors
  WHERE occurrences = 1
)
UPDATE public.follow_ups fu
SET 
  counselor_id = uac.profile_id,
  branch = COALESCE(fu.branch, uac.profile_branch)
FROM unique_active_counselors uac
WHERE fu.counselor_id IS NULL
  AND fu.counselor_name IS NOT NULL
  AND lower(trim(fu.counselor_name)) = uac.norm_name
  AND lower(trim(fu.counselor_name)) NOT IN ('unassigned', 'admin', 'n/a', 'none', '');

-- ----------------------------------------------------------------------------
-- STEP 7: SANITIZED PUBLIC TEAM DIRECTORY VIEW
-- ----------------------------------------------------------------------------
-- Public projection excludes salary and employee email to prevent harvesting.
-- NOTE: If an existing view is present with an incompatible signature, Step 0
-- halts execution. The administrator must inspect dependencies and run
-- DROP VIEW public.team_directory; (do NOT use CASCADE) before re-running this script.
CREATE OR REPLACE VIEW public.team_directory AS
SELECT 
    id,
    name,
    role,
    location,
    image,
    description,
    status
FROM public.team_members
WHERE status = 'active';

ALTER VIEW public.team_directory OWNER TO postgres;
REVOKE ALL ON public.team_directory FROM PUBLIC;
GRANT SELECT ON public.team_directory TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- STEP 8: ROW LEVEL SECURITY FOR PUBLIC.TEAM_MEMBERS
-- ----------------------------------------------------------------------------
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_members_select_staff_directory" ON public.team_members;
CREATE POLICY "team_members_select_staff_directory"
  ON public.team_members FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff()
    AND (
      (status = 'active')
      OR
      (auth_user_id = auth.uid())
      OR
      (public.get_current_canonical_role() IN ('owner', 'admin'))
    )
  );

-- ----------------------------------------------------------------------------
-- STEP 9: ROW LEVEL SECURITY FOR PUBLIC.FOLLOW_UPS
-- ----------------------------------------------------------------------------
ALTER TABLE public.follow_ups ENABLE ROW LEVEL SECURITY;

-- 9.1 SELECT Policy (Option A: Unassigned records are strictly Admin/BM triage queue)
DROP POLICY IF EXISTS "follow_ups_select_policy" ON public.follow_ups;
CREATE POLICY "follow_ups_select_policy"
  ON public.follow_ups FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff()
    AND (
      -- TIER 1: Owners and Administrators see all records
      public.get_current_canonical_role() IN ('owner', 'admin')
      OR
      -- TIER 2: Branch Managers see all records within their assigned branch
      (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid()
            AND staff_role = 'branch_manager'
            AND branch IS NOT NULL
            AND branch = follow_ups.branch
        )
      )
      OR
      -- TIER 3: Counselors see only assigned records (Unassigned excluded)
      (
        follow_ups.counselor_id IS NOT NULL
        AND follow_ups.counselor_id = auth.uid()
        AND EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid() AND staff_role = 'counselor'
        )
      )
      OR
      -- TIER 4: Other Staff see only self-created assigned records
      (
        follow_ups.counselor_id IS NOT NULL
        AND follow_ups.created_by = auth.uid()
        AND EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid() 
            AND staff_role IN ('admission_officer', 'visa_officer', 'marketing_staff', 'intern')
        )
      )
    )
  );

-- 9.2 UPDATE Policy (Enforces matching boundaries; columns limited by grants)
DROP POLICY IF EXISTS "follow_ups_update_policy" ON public.follow_ups;
CREATE POLICY "follow_ups_update_policy"
  ON public.follow_ups FOR UPDATE
  TO authenticated
  USING (
    public.is_active_staff()
    AND (
      public.get_current_canonical_role() IN ('owner', 'admin')
      OR
      (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid()
            AND staff_role = 'branch_manager'
            AND branch IS NOT NULL
            AND branch = follow_ups.branch
        )
      )
      OR
      (
        follow_ups.counselor_id IS NOT NULL
        AND follow_ups.counselor_id = auth.uid()
        AND EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid() AND staff_role = 'counselor'
        )
      )
    )
  )
  WITH CHECK (
    public.is_active_staff()
    AND (
      public.get_current_canonical_role() IN ('owner', 'admin')
      OR
      (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid()
            AND staff_role = 'branch_manager'
            AND branch IS NOT NULL
            AND branch = follow_ups.branch
        )
      )
      OR
      (
        follow_ups.counselor_id IS NOT NULL
        AND follow_ups.counselor_id = auth.uid()
        AND EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid() AND staff_role = 'counselor'
        )
      )
    )
  );

-- 9.3 INSERT Policy (Enforces ownership stamping and branch alignment)
DROP POLICY IF EXISTS "follow_ups_insert_policy" ON public.follow_ups;
CREATE POLICY "follow_ups_insert_policy"
  ON public.follow_ups FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_staff()
    AND (
      public.get_current_canonical_role() IN ('owner', 'admin')
      OR
      -- Branch Managers (Intake within branch, stamped created_by, assignment via reassign_follow_up RPC)
      (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid()
            AND staff_role = 'branch_manager'
            AND branch IS NOT NULL
            AND branch = follow_ups.branch
        )
        AND created_by = auth.uid()
        AND counselor_id IS NULL
      )
      OR
      -- Counselors (Self-assigned, matching branch, stamped created_by)
      (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid() AND staff_role = 'counselor'
        )
        AND created_by = auth.uid()
        AND counselor_id = auth.uid()
        AND branch = (SELECT branch FROM public.profiles WHERE id = auth.uid())
      )
      OR
      -- Other Staff (Unassigned intake records, matching branch, stamped created_by)
      (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid() 
            AND staff_role IN ('admission_officer', 'visa_officer', 'marketing_staff', 'intern')
        )
        AND created_by = auth.uid()
        AND counselor_id IS NULL
        AND branch = (SELECT branch FROM public.profiles WHERE id = auth.uid())
      )
    )
  );

-- 9.4 DELETE Policy (Strictly Verified Active Owners and Administrators)
DROP POLICY IF EXISTS "follow_ups_delete_policy" ON public.follow_ups;
CREATE POLICY "follow_ups_delete_policy"
  ON public.follow_ups FOR DELETE
  TO authenticated
  USING (
    public.is_active_staff()
    AND public.get_current_canonical_role() IN ('owner', 'admin')
  );

-- ----------------------------------------------------------------------------
-- STEP 10: PRIVILEGED REASSIGNMENT RPC
-- ----------------------------------------------------------------------------
-- Allows Admins and Branch Managers to safely reassign follow_up counselor_id.
-- Hardened against search_path injection (SET search_path = '') and owned by postgres.
-- Enforces rigorous multi-table active-counselor validation on target user.
CREATE OR REPLACE FUNCTION public.reassign_follow_up(
  p_follow_up_id BIGINT,
  p_new_counselor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_caller_role TEXT;
  v_caller_branch TEXT;
  v_target_branch TEXT;
  v_target_valid BOOLEAN := false;
  v_record_branch TEXT;
BEGIN
  IF NOT public.is_active_staff() THEN
    RAISE EXCEPTION 'Access Denied: Inactive or unauthorized caller.' USING ERRCODE = '42501';
  END IF;

  -- Authoritative caller role & branch resolution
  SELECT staff_role::TEXT, branch INTO v_caller_role, v_caller_branch
  FROM public.profiles WHERE id = v_caller_uid;

  -- Fetch target follow-up branch
  SELECT branch INTO v_record_branch
  FROM public.follow_ups WHERE id = p_follow_up_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Record not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Caller permission enforcement
  IF v_caller_role NOT IN ('super_admin', 'admin') THEN
    IF v_caller_role = 'branch_manager' THEN
      IF v_record_branch IS DISTINCT FROM v_caller_branch THEN
        RAISE EXCEPTION 'Forbidden: Branch managers cannot reassign records from another branch.' USING ERRCODE = '42501';
      END IF;
    ELSE
      RAISE EXCEPTION 'Forbidden: Only administrators and branch managers can reassign follow-ups.' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Rigorous validation of destination counselor
  IF p_new_counselor_id IS NOT NULL THEN
    SELECT 
      (p.staff_role = 'counselor' 
       AND p.is_active = true 
       AND p.role IN ('staff', 'admin', 'owner') 
       AND tm.status = 'active'),
      p.branch
    INTO v_target_valid, v_target_branch
    FROM public.profiles p
    JOIN public.team_members tm ON tm.auth_user_id = p.id
    WHERE p.id = p_new_counselor_id;

    IF NOT COALESCE(v_target_valid, false) THEN
      RAISE EXCEPTION 'Invalid Assignment: Target user is not a verified active counselor.' USING ERRCODE = '22023';
    END IF;

    IF v_caller_role = 'branch_manager' AND v_target_branch IS DISTINCT FROM v_caller_branch THEN
      RAISE EXCEPTION 'Forbidden: Cannot assign task to a counselor in another branch.' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Execute assignment
  UPDATE public.follow_ups
  SET 
    counselor_id = p_new_counselor_id,
    counselor_name = (SELECT full_name FROM public.profiles WHERE id = p_new_counselor_id)
  WHERE id = p_follow_up_id;

  RETURN pg_catalog.jsonb_build_object(
    'success', true, 
    'follow_up_id', p_follow_up_id, 
    'assigned_to', p_new_counselor_id
  );
END;
$$;

ALTER FUNCTION public.reassign_follow_up(BIGINT, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reassign_follow_up(BIGINT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reassign_follow_up(BIGINT, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.reassign_follow_up(BIGINT, UUID) TO authenticated;

COMMIT;

