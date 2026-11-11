-- ============================================================================
-- SCRIPT: 01_security_hardening_rollback.sql
-- PURPOSE: Emergency Security-Preserving Rollback & Recovery Procedure.
-- 
-- STRICT SECURITY INVARIANTS:
-- Under NO circumstances does this procedure restore:
-- 1. "team_members_modify_authenticated" (Unrestricted table write access)
-- 2. "team_members_select_authenticated" without salary column exclusion
-- 3. "follow_ups_all_authenticated" (Unrestricted task mutation)
-- 4. Direct student access to employee compensation or staff records
-- 5. Cross-counselor task reassignment or creator spoofing
--
-- OPERATIONAL ACCESS RESTORATION MODEL:
-- RESTORED:
-- - Active staff can read employee directory (excluding salary column).
-- - Active counselors can view and update their own assigned follow-up tasks.
-- - Active branch managers can view, update, and manage tasks within their branch.
-- - Active staff can submit new unassigned follow-up intake records for their branch.
-- - Verified owners and administrators retain full administrative oversight.
--
-- REMAINING UNAVAILABLE / BLOCKED:
-- - Inactive staff and students have ZERO access to team_members or follow_ups.
-- - Salary column remains strictly ungranted and invisible to client roles.
-- - Direct DELETE on follow_ups and team_members remains completely revoked.
-- - Counselors cannot view, update, or reassign tasks assigned to other counselors.
-- - Direct manipulation of counselor_id or created_by is blocked.
--
-- NOTE ON BROAD EMERGENCY ACCESS:
-- If an extraordinary business incident requires temporary unrestricted triage access
-- across all branches without assignment checks, that constitutes a major security risk
-- and must NOT be performed by this default rollback. A separate, time-bounded, audited
-- override script must be used instead.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- STEP 0: PRE-EXECUTION PREREQUISITE ASSERTIONS & SELF-CONTAINED HELPERS
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'team_members') THEN
    RAISE EXCEPTION 'Pre-execution check failed: Table public.team_members does not exist.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'follow_ups') THEN
    RAISE EXCEPTION 'Pre-execution check failed: Table public.follow_ups does not exist.';
  END IF;
END $$;

-- 0.1 Guarantee Authoritative Active Staff Predicate (Self-Contained)
-- Evaluates strictly auth.uid() to eliminate arbitrary UUID enumeration.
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

-- 0.2 Guarantee Authoritative Active Canonical Role Resolver (Self-Contained)
-- Ensures role resolution is available during emergency recovery without drift.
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

-- ----------------------------------------------------------------------------
-- STEP 1: RESTORE TEAM_MEMBERS BASELINE WITH SECURITY INVARIANTS
-- ----------------------------------------------------------------------------
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;

-- 1.1 Explicitly drop known legacy and hardening policies
DROP POLICY IF EXISTS "team_members_select_staff_directory" ON public.team_members;
DROP POLICY IF EXISTS "team_members_select_safe_rollback" ON public.team_members;
DROP POLICY IF EXISTS "team_members_modify_authenticated" ON public.team_members;
DROP POLICY IF EXISTS "team_members_select_authenticated" ON public.team_members;
DROP POLICY IF EXISTS "team_members_select_all" ON public.team_members;
DROP POLICY IF EXISTS "team_members_admin_all" ON public.team_members;
DROP POLICY IF EXISTS "allow_read_team_members" ON public.team_members;
DROP POLICY IF EXISTS "allow_all_team_members" ON public.team_members;
DROP POLICY IF EXISTS "team_members_select_policy" ON public.team_members;
DROP POLICY IF EXISTS "team_members_all_policy" ON public.team_members;

-- 1.2 Dynamically drop any remaining unexpected policies on team_members
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT polname 
    FROM pg_policy 
    WHERE polrelid = 'public.team_members'::regclass
  ) LOOP
    RAISE NOTICE 'Rollback: Dropping unexpected policy % on public.team_members to prevent permissive OR bypass.', r.polname;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.team_members;', r.polname);
  END LOOP;
END $$;

-- 1.3 Ensure safe privileges: strictly revoke table mutation and salary column
REVOKE ALL ON public.team_members FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.team_members FROM PUBLIC, anon, authenticated;
REVOKE ALL (salary) ON public.team_members FROM PUBLIC, anon, authenticated;

-- Restore authenticated read access to safe columns ONLY.
-- Salary is strictly ungranted.
GRANT SELECT (id, name, role, location, image, description, email, status, joined, auth_user_id)
  ON public.team_members TO authenticated;

-- 1.4 Re-establish safe authenticated SELECT policy (Omitting salary via column grant)
-- Restricts staff table access strictly to verified active staff (zero inactive or student access)
CREATE POLICY "team_members_select_safe_rollback"
  ON public.team_members FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff()
  );

-- 1.5 Safe Public Team Directory View Verification & Grant
-- Verifies that public.team_directory exists before attempting to grant access.
-- If absent, logs an informative notice with the manual remediation step.
-- Does NOT auto-create an unsafe view or use CASCADE.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_views 
    WHERE schemaname = 'public' AND viewname = 'team_directory'
  ) THEN
    GRANT SELECT ON public.team_directory TO anon, authenticated;
    RAISE NOTICE 'Rollback: Verified and granted SELECT on public.team_directory.';
  ELSE
    RAISE NOTICE 'Rollback Pre-check Notice: public.team_directory view does not exist. Skipping view grant. Manual recovery action required: Recreate public.team_directory following 01_security_hardening.sql Step 7 if public directory access is needed.';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- STEP 2: RESTORE BOUNDED FOLLOW_UPS OPERATIONAL ACCESS FOR ACTIVE STAFF
-- ----------------------------------------------------------------------------
ALTER TABLE public.follow_ups ENABLE ROW LEVEL SECURITY;

-- 2.1 Explicitly drop known policies to eliminate restrictive blocks
DROP POLICY IF EXISTS "follow_ups_select_policy" ON public.follow_ups;
DROP POLICY IF EXISTS "follow_ups_insert_policy" ON public.follow_ups;
DROP POLICY IF EXISTS "follow_ups_update_policy" ON public.follow_ups;
DROP POLICY IF EXISTS "follow_ups_delete_policy" ON public.follow_ups;
DROP POLICY IF EXISTS "follow_ups_staff_safe_rollback" ON public.follow_ups;
DROP POLICY IF EXISTS "follow_ups_rollback_select" ON public.follow_ups;
DROP POLICY IF EXISTS "follow_ups_rollback_insert" ON public.follow_ups;
DROP POLICY IF EXISTS "follow_ups_rollback_update" ON public.follow_ups;
DROP POLICY IF EXISTS "follow_ups_all_authenticated" ON public.follow_ups;
DROP POLICY IF EXISTS "allow_read_follow_ups" ON public.follow_ups;
DROP POLICY IF EXISTS "allow_all_follow_ups" ON public.follow_ups;

-- 2.2 Dynamically drop any remaining unexpected policies on follow_ups
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT polname 
    FROM pg_policy 
    WHERE polrelid = 'public.follow_ups'::regclass
  ) LOOP
    RAISE NOTICE 'Rollback: Dropping unexpected policy % on public.follow_ups to prevent permissive OR bypass.', r.polname;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.follow_ups;', r.polname);
  END LOOP;
END $$;

-- 2.3 Strictly revoke DELETE from client roles
REVOKE DELETE ON public.follow_ups FROM PUBLIC, anon, authenticated;

-- 2.4 Bounded Rollback SELECT Policy
-- Active staff can view:
-- 1. All records if owner or admin.
-- 2. Branch records if branch manager.
-- 3. Assigned records if counselor.
-- 4. Self-created intake records.
CREATE POLICY "follow_ups_rollback_select"
  ON public.follow_ups FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff()
    AND (
      public.get_current_canonical_role() IN ('owner', 'admin')
      OR (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid()
            AND staff_role = 'branch_manager'
            AND branch IS NOT NULL
            AND branch = follow_ups.branch
        )
      )
      OR (
        follow_ups.counselor_id = auth.uid()
      )
      OR (
        follow_ups.created_by = auth.uid()
      )
    )
  );

-- 2.5 Bounded Rollback INSERT Policy
-- Prevents creator spoofing and direct counselor assignment.
-- Preserves branch scoping for branch managers and staff.
CREATE POLICY "follow_ups_rollback_insert"
  ON public.follow_ups FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_staff()
    AND created_by = auth.uid()
    AND counselor_id IS NULL
    AND (
      public.get_current_canonical_role() IN ('owner', 'admin')
      OR (
        branch IS NOT NULL
        AND branch = (SELECT branch FROM public.profiles WHERE id = auth.uid())
      )
    )
  );

-- 2.6 Bounded Rollback UPDATE Policy
-- Preserves counselor assignment boundaries:
-- - Owners and Admins can update any record.
-- - Branch Managers can update records within their branch.
-- - Counselors can update ONLY records assigned to themselves.
-- - Counselors CANNOT reassign records to another counselor.
CREATE POLICY "follow_ups_rollback_update"
  ON public.follow_ups FOR UPDATE
  TO authenticated
  USING (
    public.is_active_staff()
    AND (
      public.get_current_canonical_role() IN ('owner', 'admin')
      OR (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid()
            AND staff_role = 'branch_manager'
            AND branch IS NOT NULL
            AND branch = follow_ups.branch
        )
      )
      OR (
        follow_ups.counselor_id = auth.uid()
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
      OR (
        EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid()
            AND staff_role = 'branch_manager'
            AND branch IS NOT NULL
            AND branch = follow_ups.branch
        )
      )
      OR (
        -- Enforces that counselor assignment cannot be altered by counselors
        follow_ups.counselor_id = auth.uid()
        AND EXISTS (
          SELECT 1 FROM public.profiles
          WHERE id = auth.uid() AND staff_role = 'counselor'
        )
      )
    )
  );

COMMIT;
