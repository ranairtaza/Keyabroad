-- ============================================================================
-- SCRIPT: 02_post_migration_verification.sql
-- PURPOSE: Execute diagnostic verification queries to confirm database
--          hardening, column-level grant isolation, and active-staff invariants.
-- SAFETY: Strictly read-only queries. Zero state modification.
--
-- SCOPE & ARCHITECTURAL DISTINCTION:
-- 1. CATALOG & ACL VERIFICATION: Checks 1-8, 10, and 11 inspect PostgreSQL system
--    catalogs (pg_policies, information_schema, pg_proc, pg_roles, pg_class, pg_index)
--    and ACL permission functions (has_sequence_privilege, has_function_privilege).
-- 2. DATA DISTRIBUTION AUDIT: Check 9 audits table row allocation status.
-- 3. RUNTIME RLS AUTHORIZATION NOTE: Catalog checks verify policy definitions, role arrays,
--    and grants. Full runtime row filtering behavior under specific user JWT claims is
--    evaluated at the application / client session layer and automated integration test suite.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- CHECK 1: CONFIRM ZERO UNEXPECTED OR VULNERABLE POLICIES EXIST
-- ----------------------------------------------------------------------------
-- Audits all policies on public.team_members and public.follow_ups.
-- Reports ANY policy that is not one of the 5 authorized hardened policies.
-- Expected Result: Zero rows returned. Any row indicates an unexpected or vulnerable policy.
SELECT 
  schemaname, 
  tablename, 
  policyname, 
  roles, 
  cmd, 
  permissive,
  'FAIL: Unexpected or vulnerable policy found on secured table!' AS status
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('team_members', 'follow_ups')
  AND (
    (tablename = 'team_members' AND policyname != 'team_members_select_staff_directory')
    OR
    (tablename = 'follow_ups' AND policyname NOT IN (
      'follow_ups_select_policy',
      'follow_ups_insert_policy',
      'follow_ups_update_policy',
      'follow_ups_delete_policy'
    ))
  );

-- ----------------------------------------------------------------------------
-- CHECK 2: VERIFY EXACT SET OF 5 HARDENED POLICIES (CMD, ROLES, QUAL, WITH_CHECK)
-- ----------------------------------------------------------------------------
-- Confirms the existence, exact role array, command, permissive mode (text), and
-- catalog presence of USING (qual) and WITH CHECK expressions for each expected policy.
-- Rejects extra roles such as anon or public.
-- Expected Result: Exactly 5 rows returned, each with status indicating verified catalog entry.
-- Note: Catalog presence of expressions confirms DDL application; full runtime
-- authorization logic behavior is validated at the application/integration test suite.
WITH expected_policies AS (
  SELECT * FROM (
    VALUES 
      ('team_members', 'team_members_select_staff_directory', 'SELECT', 'PERMISSIVE', true, false),
      ('follow_ups', 'follow_ups_select_policy', 'SELECT', 'PERMISSIVE', true, false),
      ('follow_ups', 'follow_ups_insert_policy', 'INSERT', 'PERMISSIVE', false, true),
      ('follow_ups', 'follow_ups_update_policy', 'UPDATE', 'PERMISSIVE', true, true),
      ('follow_ups', 'follow_ups_delete_policy', 'DELETE', 'PERMISSIVE', true, false)
  ) AS t(exp_table, exp_policy, exp_cmd, exp_permissive, needs_qual, needs_with_check)
)
SELECT 
  e.exp_table AS tablename,
  e.exp_policy AS policyname,
  e.exp_cmd AS expected_cmd,
  p.cmd AS actual_cmd,
  p.roles AS actual_roles,
  p.permissive AS actual_permissive,
  (p.qual IS NOT NULL) AS has_qual,
  (p.with_check IS NOT NULL) AS has_with_check,
  CASE 
    WHEN p.policyname IS NULL THEN 'FAIL: Expected policy missing from pg_policies!'
    WHEN p.cmd != e.exp_cmd THEN 'FAIL: Policy command mismatch (expected ' || e.exp_cmd || ', got ' || COALESCE(p.cmd, 'NULL') || ')!'
    WHEN p.permissive::text != e.exp_permissive THEN 'FAIL: Policy permissive text mismatch (expected ' || e.exp_permissive || ', got ' || COALESCE(p.permissive::text, 'NULL') || ')!'
    WHEN p.roles IS NULL OR p.roles != ARRAY['authenticated'::name] THEN 'FAIL: Policy roles mismatch (expected exactly {authenticated}, got ' || COALESCE(p.roles::text, 'NULL') || ')!'
    WHEN ('anon' = ANY(p.roles)) OR ('public' = ANY(p.roles)) THEN 'FAIL: Insecure role (anon or public) included in policy roles!'
    WHEN e.needs_qual AND p.qual IS NULL THEN 'FAIL: Required USING (qual) expression missing from catalog!'
    WHEN e.needs_with_check AND p.with_check IS NULL THEN 'FAIL: Required WITH CHECK expression missing from catalog!'
    ELSE 'PASS: Policy catalog entry verified (roles={authenticated}, cmd=' || p.cmd || ', permissive=' || p.permissive || ', expressions present)'
  END AS status,
  p.qual,
  p.with_check
FROM expected_policies e
LEFT JOIN pg_policies p 
  ON p.schemaname = 'public' 
  AND p.tablename = e.exp_table 
  AND p.policyname = e.exp_policy
ORDER BY e.exp_table, e.exp_policy;

-- ----------------------------------------------------------------------------
-- CHECK 3: VERIFY TABLE-LEVEL AND COLUMN-LEVEL SELECT GRANTS (PUBLIC, ANON, AUTHENTICATED)
-- ----------------------------------------------------------------------------
-- Inspects PUBLIC grants directly via pg_class.relacl and pg_attribute.attacl (grantee = 0).
-- Inspects anon and authenticated via has_table_privilege and has_column_privilege
-- to account for effective/inherited privileges.
-- Expected:
-- 1. team_members: table-level SELECT ungranted to PUBLIC, anon, and authenticated.
-- 2. team_members.salary: SELECT strictly ungranted to PUBLIC (grantee=0), anon, and authenticated.
-- 3. team_members safe columns: granted only to authenticated (anon and PUBLIC have 0).
-- 4. follow_ups: table-level SELECT granted to authenticated; strictly ungranted to PUBLIC and anon.
WITH target_tables AS (
  SELECT unnest(ARRAY['team_members', 'follow_ups']) AS table_name
),
table_acl_summary AS (
  SELECT 
    t.table_name,
    -- Inspect PUBLIC (grantee = 0) directly from catalog relacl
    EXISTS (
      SELECT 1 
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
      WHERE n.nspname = 'public' 
        AND c.relname = t.table_name
        AND acl.grantee = 0 
        AND acl.privilege_type = 'SELECT'
    ) AS public_has_table_select,
    -- Effective table-level privilege for real roles
    has_table_privilege('anon', 'public.' || quote_ident(t.table_name), 'SELECT') AS anon_has_table_select,
    has_table_privilege('authenticated', 'public.' || quote_ident(t.table_name), 'SELECT') AS authenticated_has_table_select
  FROM target_tables t
),
salary_priv_summary AS (
  SELECT 
    EXISTS (
      SELECT 1 
      FROM pg_attribute a
      CROSS JOIN aclexplode(COALESCE(a.attacl, '{}'::aclitem[])) acl
      WHERE a.attrelid = 'public.team_members'::regclass
        AND a.attname = 'salary'
        AND acl.grantee = 0 
        AND acl.privilege_type = 'SELECT'
    ) AS public_has_salary_col_select,
    has_column_privilege('anon', 'public.team_members', 'salary', 'SELECT') AS anon_has_salary_col_select,
    has_column_privilege('authenticated', 'public.team_members', 'salary', 'SELECT') AS authenticated_has_salary_col_select
)
SELECT 
  tas.table_name,
  tas.public_has_table_select,
  tas.anon_has_table_select,
  tas.authenticated_has_table_select,
  CASE 
    WHEN tas.table_name = 'team_members' THEN (
      SELECT 'salary_select: public=' || sps.public_has_salary_col_select || 
             ', anon=' || sps.anon_has_salary_col_select || 
             ', auth=' || sps.authenticated_has_salary_col_select
      FROM salary_priv_summary sps
    )
    ELSE 'N/A (table-level grant used)'
  END AS salary_isolation_status,
  CASE 
    WHEN tas.table_name = 'team_members' AND (tas.public_has_table_select OR tas.anon_has_table_select) THEN 
      'FAIL: team_members table-level SELECT granted to PUBLIC or anon!'
    WHEN tas.table_name = 'team_members' AND tas.authenticated_has_table_select THEN 
      'FAIL: team_members table-level SELECT granted to authenticated (bypasses column isolation)!'
    WHEN tas.table_name = 'team_members' AND (
      SELECT sps.public_has_salary_col_select OR sps.anon_has_salary_col_select OR sps.authenticated_has_salary_col_select
      FROM salary_priv_summary sps
    ) THEN 'FAIL: Salary column is accessible to PUBLIC, anon, or authenticated!'
    WHEN tas.table_name = 'follow_ups' AND (tas.public_has_table_select OR tas.anon_has_table_select) THEN 
      'FAIL: follow_ups table SELECT granted to PUBLIC or anon!'
    WHEN tas.table_name = 'follow_ups' AND NOT tas.authenticated_has_table_select THEN 
      'FAIL: follow_ups table SELECT missing for authenticated!'
    ELSE 'PASS: SELECT privileges correctly bounded'
  END AS evaluation_status
FROM table_acl_summary tas
ORDER BY tas.table_name;

-- ----------------------------------------------------------------------------
-- CHECK 4: VERIFY MUTATION PRIVILEGES (INSERT, UPDATE, DELETE) TABLE & COLUMN LEVELS
-- ----------------------------------------------------------------------------
-- Inspects PUBLIC grants via catalog relacl/attacl (grantee = 0).
-- Inspects anon and authenticated via has_table_privilege and has_column_privilege.
-- Expected:
-- 1. team_members: ZERO mutation privileges (table or column) for PUBLIC, anon, authenticated.
-- 2. follow_ups: ZERO mutation privileges for PUBLIC and anon. DELETE revoked for authenticated.
--    INSERT and UPDATE table-level granted only to authenticated.
WITH checked_tables AS (
  SELECT unnest(ARRAY['team_members', 'follow_ups']) AS table_name
),
checked_privs AS (
  SELECT unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS privilege_type
),
mutation_matrix AS (
  SELECT 
    t.table_name,
    p.privilege_type,
    -- Inspect PUBLIC (grantee = 0) in table relacl
    EXISTS (
      SELECT 1 
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
      WHERE n.nspname = 'public' 
        AND c.relname = t.table_name
        AND acl.grantee = 0 
        AND acl.privilege_type = p.privilege_type
    ) AS public_table_has_priv,
    -- Inspect PUBLIC (grantee = 0) across all columns in attacl
    EXISTS (
      SELECT 1 
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN aclexplode(COALESCE(a.attacl, '{}'::aclitem[])) acl
      WHERE n.nspname = 'public' 
        AND c.relname = t.table_name
        AND a.attnum > 0 AND NOT a.attisdropped
        AND acl.grantee = 0 
        AND acl.privilege_type = p.privilege_type
    ) AS public_col_has_priv,
    -- Actual roles table & column privileges
    has_table_privilege('anon', 'public.' || quote_ident(t.table_name), p.privilege_type) AS anon_table_has_priv,
    has_table_privilege('authenticated', 'public.' || quote_ident(t.table_name), p.privilege_type) AS auth_table_has_priv
  FROM checked_tables t
  CROSS JOIN checked_privs p
)
SELECT 
  table_name,
  privilege_type,
  public_table_has_priv,
  public_col_has_priv,
  anon_table_has_priv,
  auth_table_has_priv,
  CASE 
    -- team_members must NEVER allow client mutations
    WHEN table_name = 'team_members' AND (public_table_has_priv OR public_col_has_priv OR anon_table_has_priv OR auth_table_has_priv) THEN 
      'FAIL: team_members has unexpected ' || privilege_type || ' privilege granted!'
    -- follow_ups must NEVER allow PUBLIC or anon mutations
    WHEN table_name = 'follow_ups' AND (public_table_has_priv OR public_col_has_priv OR anon_table_has_priv) THEN 
      'FAIL: follow_ups ' || privilege_type || ' granted to PUBLIC or anon!'
    -- follow_ups DELETE must remain strictly revoked
    WHEN table_name = 'follow_ups' AND privilege_type = 'DELETE' AND auth_table_has_priv THEN 
      'FAIL: follow_ups DELETE privilege must remain revoked from authenticated!'
    -- follow_ups INSERT & UPDATE are expected for authenticated
    WHEN table_name = 'follow_ups' AND privilege_type IN ('INSERT', 'UPDATE') AND NOT auth_table_has_priv THEN 
      'FAIL: follow_ups missing expected ' || privilege_type || ' table privilege for authenticated!'
    ELSE 'PASS: Privilege state verified secure'
  END AS evaluation_status
FROM mutation_matrix
ORDER BY table_name, privilege_type;

-- ----------------------------------------------------------------------------
-- CHECK 5: VERIFY PUBLIC TEAM_DIRECTORY VIEW PROJECTION (EXACT 7 COLUMNS)
-- ----------------------------------------------------------------------------
-- Expected: Exactly 7 approved columns in correct ordinal order.
-- Sensitive columns (salary, email) must be absent.
-- Missing expected columns or unexpected columns produce an explicit FAIL.
WITH expected_view_cols AS (
  SELECT * FROM (
    VALUES 
      (1, 'id'),
      (2, 'name'),
      (3, 'role'),
      (4, 'location'),
      (5, 'image'),
      (6, 'description'),
      (7, 'status')
  ) AS t(exp_pos, exp_col)
),
actual_view_cols AS (
  SELECT 
    ordinal_position,
    column_name,
    data_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'team_directory'
)
SELECT 
  COALESCE(a.ordinal_position, e.exp_pos) AS position,
  COALESCE(a.column_name, e.exp_col) AS column_name,
  a.data_type,
  CASE 
    WHEN NOT EXISTS (SELECT 1 FROM pg_views WHERE schemaname = 'public' AND viewname = 'team_directory') THEN
      'FAIL: public.team_directory view does not exist!'
    WHEN a.column_name IS NULL THEN 
      'FAIL: Expected column ' || e.exp_col || ' is missing from view!'
    WHEN e.exp_col IS NULL THEN 
      'FAIL: Unexpected column ' || a.column_name || ' found in public view projection!'
    WHEN a.column_name IN ('salary', 'email') THEN 
      'FAIL: Sensitive column leaked in public view!'
    WHEN a.ordinal_position != e.exp_pos THEN 
      'FAIL: Ordinal position mismatch for column ' || a.column_name
    ELSE 'PASS: Approved column verified at correct position'
  END AS status
FROM expected_view_cols e
FULL OUTER JOIN actual_view_cols a ON e.exp_col = a.column_name
ORDER BY position;

-- ----------------------------------------------------------------------------
-- CHECK 6: VERIFY SCHEMA EXTENSIONS ON FOLLOW_UPS (COUNSELOR_ID, CREATED_BY, BRANCH)
-- ----------------------------------------------------------------------------
-- Expected: Exactly 3 extensions. Any missing extension produces an explicit FAIL.
WITH expected_cols AS (
  SELECT * FROM (
    VALUES 
      ('counselor_id', 'uuid'),
      ('created_by', 'uuid'),
      ('branch', 'text')
  ) AS t(exp_col, exp_type)
),
actual_cols AS (
  SELECT 
    column_name, 
    data_type, 
    is_nullable, 
    column_default
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'follow_ups'
    AND column_name IN ('counselor_id', 'created_by', 'branch')
)
SELECT 
  e.exp_col AS column_name,
  e.exp_type AS expected_type,
  a.data_type AS actual_type,
  a.is_nullable,
  a.column_default,
  CASE 
    WHEN a.column_name IS NULL THEN 'FAIL: Required schema extension column missing!'
    WHEN a.data_type != e.exp_type AND NOT (e.exp_type = 'text' AND a.data_type LIKE '%character%') THEN 
      'FAIL: Column type mismatch (expected ' || e.exp_type || ', got ' || a.data_type || ')!'
    ELSE 'PASS: Schema extension present and verified'
  END AS status
FROM expected_cols e
LEFT JOIN actual_cols a ON e.exp_col = a.column_name
ORDER BY e.exp_col;

-- ----------------------------------------------------------------------------
-- CHECK 7: VERIFY PERFORMANCE INDEXES ON FOLLOW_UPS (TABLE, COLUMNS, VALIDITY)
-- ----------------------------------------------------------------------------
-- Verifies:
-- 1. Index exists in catalog.
-- 2. Index is on public.follow_ups table.
-- 3. Index targets the exact expected column.
-- 4. Index is marked valid (indisvalid = true).
-- Expected Result: Exactly 3 rows, all status 'PASS: Index verified valid on target column'.
WITH expected_indexes AS (
  SELECT * FROM (
    VALUES 
      ('idx_follow_ups_counselor_id', 'counselor_id'),
      ('idx_follow_ups_created_by', 'created_by'),
      ('idx_follow_ups_branch', 'branch')
  ) AS t(exp_index, exp_col)
),
actual_indexes AS (
  SELECT 
    c.relname AS indexname,
    t.relname AS tablename,
    i.indisvalid,
    pg_get_indexdef(i.indexrelid) AS indexdef
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_class t ON t.oid = i.indrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'follow_ups'
)
SELECT 
  e.exp_index AS indexname,
  'follow_ups' AS expected_table,
  e.exp_col AS expected_column,
  a.tablename AS actual_table,
  COALESCE(a.indisvalid, false) AS is_valid,
  a.indexdef,
  CASE 
    WHEN a.indexname IS NULL THEN 'FAIL: Required performance index missing from public.follow_ups!'
    WHEN NOT a.indisvalid THEN 'FAIL: Index exists but is marked INVALID (indisvalid = false)!'
    WHEN a.indexdef NOT LIKE '%(' || e.exp_col || ')%' THEN 'FAIL: Index definition does not target column ' || e.exp_col || '!'
    ELSE 'PASS: Index verified valid on target column'
  END AS status
FROM expected_indexes e
LEFT JOIN actual_indexes a ON e.exp_index = a.indexname
ORDER BY e.exp_index;

-- ----------------------------------------------------------------------------
-- CHECK 8: VERIFY CORE FUNCTIONS VIA EXACT SIGNATURES (OWNER, SECURITY DEFINER, EXACTLY EMPTY SEARCH PATH)
-- ----------------------------------------------------------------------------
-- Resolves exact signatures via to_regprocedure() to prevent overload ambiguity.
-- Verifies that proowner is postgres, prosecdef is true, and search_path is EXACTLY empty.
-- Expected Result: Exactly 3 rows, all status 'PASS: Hardened SECURITY DEFINER function verified with empty search_path'.
WITH expected_functions AS (
  SELECT 
    sig,
    to_regprocedure(sig) AS proc_oid
  FROM (
    VALUES 
      ('public.get_current_canonical_role()'),
      ('public.is_active_staff()'),
      ('public.reassign_follow_up(bigint, uuid)')
  ) AS t(sig)
)
SELECT 
  e.sig AS routine_signature,
  (e.proc_oid IS NOT NULL) AS function_exists,
  COALESCE(p.prosecdef, false) AS is_security_definer,
  COALESCE(r.rolname, 'NONE') AS function_owner,
  COALESCE(array_to_string(p.proconfig, ', '), 'NONE') AS runtime_config,
  CASE 
    WHEN e.proc_oid IS NULL THEN 'FAIL: Expected function signature not found in catalog!'
    WHEN NOT p.prosecdef THEN 'FAIL: Function is not SECURITY DEFINER!'
    WHEN r.rolname != 'postgres' THEN 'FAIL: Function owner is ' || r.rolname || ' (expected postgres)!'
    WHEN p.proconfig IS NULL OR NOT ('search_path=' = ANY(p.proconfig) OR 'search_path=""' = ANY(p.proconfig)) THEN 
      'FAIL: Function runtime search_path is missing or not configured!'
    WHEN EXISTS (
      SELECT 1 FROM unnest(p.proconfig) cfg 
      WHERE cfg LIKE 'search_path=%' AND cfg NOT IN ('search_path=', 'search_path=""')
    ) THEN 'FAIL: Function runtime search_path is not empty!'
    ELSE 'PASS: Hardened SECURITY DEFINER function verified with empty search_path'
  END AS status
FROM expected_functions e
LEFT JOIN pg_proc p ON p.oid = e.proc_oid
LEFT JOIN pg_roles r ON r.oid = p.proowner
ORDER BY e.sig;

-- ----------------------------------------------------------------------------
-- CHECK 9: AUDIT FOLLOW_UPS BACKFILL DISTRIBUTION
-- ----------------------------------------------------------------------------
-- Diagnostic check displaying the post-backfill count of assigned vs unassigned records.
SELECT 
  CASE 
    WHEN counselor_id IS NOT NULL THEN 'ASSIGNED_TO_VERIFIED_STAFF'
    ELSE 'UNASSIGNED_OR_AMBIGUOUS (ADMIN_TRIAGE_QUEUE)'
  END AS allocation_status,
  count(*) AS record_count
FROM public.follow_ups
GROUP BY (counselor_id IS NOT NULL);

-- ----------------------------------------------------------------------------
-- CHECK 10: VERIFY SEQUENCE EXISTENCE AND PERMISSIONS FOR FOLLOW_UPS
-- ----------------------------------------------------------------------------
-- Confirms whether follow_ups.id sequence exists and authenticated users have USAGE.
-- Always returns exactly one row: explicitly flags missing sequence vs missing privilege.
WITH seq_lookup AS (
  SELECT pg_get_serial_sequence('public.follow_ups', 'id') AS seq_name
)
SELECT 
  COALESCE(s.seq_name, 'NONE / IDENTITY') AS sequence_name,
  CASE 
    WHEN s.seq_name IS NULL THEN false
    ELSE EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' 
        AND c.relkind = 'S' 
        AND quote_ident(n.nspname) || '.' || quote_ident(c.relname) = s.seq_name
    )
  END AS sequence_exists,
  CASE 
    WHEN s.seq_name IS NULL THEN NULL
    ELSE has_sequence_privilege('authenticated', s.seq_name, 'USAGE')
  END AS authenticated_has_usage,
  CASE 
    WHEN s.seq_name IS NULL THEN 'INFO: No serial sequence linked to public.follow_ups.id (IDENTITY or manual integer PK)'
    WHEN NOT EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' 
        AND c.relkind = 'S' 
        AND quote_ident(n.nspname) || '.' || quote_ident(c.relname) = s.seq_name
    ) THEN 'FAIL: Sequence resolved by pg_get_serial_sequence does not exist in pg_class!'
    WHEN has_sequence_privilege('authenticated', s.seq_name, 'USAGE') THEN 'PASS: Sequence exists and USAGE verified for authenticated'
    ELSE 'FAIL: Sequence exists but USAGE privilege is missing for authenticated!'
  END AS evaluation_status
FROM seq_lookup s;

-- ----------------------------------------------------------------------------
-- CHECK 11: VERIFY ROUTINE EXISTENCE AND EXECUTION PRIVILEGES (PUBLIC, ANON, AUTHENTICATED)
-- ----------------------------------------------------------------------------
-- Resolves exact routine signatures via to_regprocedure() to prevent overload ambiguity.
-- Inspects pg_proc.proacl via aclexplode() to explicitly detect PUBLIC grants (grantee = 0).
-- Expected Result:
-- 1. routine_exists = TRUE
-- 2. public_has_execute = FALSE
-- 3. anon_can_execute = FALSE
-- 4. authenticated_can_execute = TRUE
-- Returns exactly 3 rows.
WITH expected_routines AS (
  SELECT 
    sig,
    to_regprocedure(sig) AS proc_oid
  FROM (
    VALUES 
      ('public.get_current_canonical_role()'),
      ('public.is_active_staff()'),
      ('public.reassign_follow_up(bigint, uuid)')
  ) AS t(sig)
)
SELECT 
  e.sig AS routine_signature,
  (e.proc_oid IS NOT NULL) AS routine_exists,
  CASE 
    WHEN e.proc_oid IS NULL THEN NULL
    WHEN p.proacl IS NULL THEN true -- Default PostgreSQL privileges grant EXECUTE to PUBLIC
    ELSE EXISTS (
      SELECT 1 
      FROM aclexplode(p.proacl) acl 
      WHERE acl.grantee = 0 
        AND acl.privilege_type = 'EXECUTE'
    )
  END AS public_has_execute,
  CASE 
    WHEN e.proc_oid IS NULL THEN NULL
    ELSE has_function_privilege('anon', e.proc_oid, 'EXECUTE')
  END AS anon_can_execute,
  CASE 
    WHEN e.proc_oid IS NULL THEN NULL
    ELSE has_function_privilege('authenticated', e.proc_oid, 'EXECUTE')
  END AS authenticated_can_execute,
  COALESCE(array_to_string(p.proacl, ', '), 'NULL (DEFAULT PERMISSIONS)') AS catalog_proacl,
  CASE 
    WHEN e.proc_oid IS NULL THEN 'FAIL: Routine signature not found in database catalog!'
    WHEN p.proacl IS NULL THEN 'FAIL: Function proacl is NULL (PostgreSQL default grants EXECUTE to PUBLIC)!'
    WHEN EXISTS (
      SELECT 1 FROM aclexplode(p.proacl) acl WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
    ) THEN 'FAIL: Explicit EXECUTE privilege granted to PUBLIC (grantee = 0) in proacl!'
    WHEN has_function_privilege('anon', e.proc_oid, 'EXECUTE') THEN 'FAIL: Role anon has EXECUTE privilege!'
    WHEN NOT has_function_privilege('authenticated', e.proc_oid, 'EXECUTE') THEN 'FAIL: Role authenticated lacks EXECUTE privilege!'
    ELSE 'PASS: Routine secured (PUBLIC/anon blocked, authenticated granted)'
  END AS evaluation_status
FROM expected_routines e
LEFT JOIN pg_proc p ON p.oid = e.proc_oid;
