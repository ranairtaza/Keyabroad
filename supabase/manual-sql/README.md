# Supabase Manual Security Deployment Package

This directory contains the self-contained, reviewable SQL deployment package for the KeyAbroad database security hardening remediation.

## Important Operational Principles
1. **Never Automatically Applied**: These migrations are not run by CI/CD or automated scripts.
2. **Review Before Execution**: A database administrator or project owner must inspect and manually execute these scripts in the Supabase Cloud SQL Editor.
3. **Decoupled Architecture**: Application code deployment and database schema updates are strictly separated into two independent acceptance gates.
4. **No Hardcoded Credentials**: These SQL scripts contain zero credentials, API keys, or project-specific secrets.
5. **No Production Execution Claimed**: This package is prepared and statically verified; live execution must be performed manually in the target Supabase environment.

---

## Deployment Package Contents

| File | Purpose | Execution Context |
| :--- | :--- | :--- |
| `01_security_hardening.sql` | Primary remediation migration. Drops vulnerable policies, dynamically cleans up unexpected policies, revokes table mutations, establishes column grants, extends schema, applies hardened RLS, and creates public views and RPCs. | Supabase Dashboard SQL Editor (Run Once) |
| `01_security_hardening_rollback.sql` | Emergency security-preserving rollback script. Restores bounded operational staff access using authoritative active-staff and canonical-role invariants without broad unrestricted write access, salary leaks, or cross-counselor assignment manipulation. | Supabase Dashboard SQL Editor (Emergency Only) |
| `02_post_migration_verification.sql` | Automated validation suite. Runs 11 diagnostic checks inspecting PostgreSQL catalogs and ACLs, validating policy commands, exact role arrays, text permissive mode, column isolation, mutation revocation, valid index targets, empty search_path, sequence grants, and RPC privileges. | Supabase Dashboard SQL Editor (Post-Migration) |
| `README.md` | Comprehensive operational documentation, preflight requirements, verification guide, and rollback runbooks. | Reference Document |

---

## Security Architecture & Remediation Highlights

### 1. Strict INSERT Authorization (`follow_ups`)
- Every authenticated role (including administrators and owners) inserting into `public.follow_ups` must satisfy `created_by = auth.uid()` and `counselor_id IS NULL`.
- Direct client `INSERT` creates unassigned triage-queue records only. Initial counselor assignment cannot be forced on insert.
- Counselor assignment is strictly performed through the privileged `reassign_follow_up` RPC.
- Branch scoping is preserved: branch managers and staff can insert only for their designated branch, while administrators and owners can insert across any branch.

### 2. Hardened DELETE Authorization (`follow_ups`)
- `follow_ups_delete_policy` strictly requires both `public.is_active_staff()` and `public.get_current_canonical_role() IN ('owner', 'admin')`.
- `public.get_current_canonical_role()` requires an active `profiles` record (`is_active = true`), an active `team_members` record (`status = 'active'`), and non-student role (`role IN ('staff', 'admin', 'owner')`).
- Inactive profiles, deleted employees, and students can never qualify as administrators or delete records.

### 3. Unified Canonical Role Consistency
- `public.get_current_canonical_role()` consistently recognizes owners and administrators across `team_members.role`, `profiles.staff_role` (`'owner'`, `'super_admin'`, `'super admin'`, `'admin'`), and `profiles.role` (`'owner'`, `'admin'`).
- In `public.reassign_follow_up`, callers with `staff_role = 'owner'` or `role = 'owner'` are recognized as authorized administrators and are never rejected or constrained by branch boundaries.

### 4. Dynamic Policy Inventory & Elimination of OR Bypasses
- In PostgreSQL, permissive policies on the same table combine via `OR`.
- Both `01_security_hardening.sql` and `01_security_hardening_rollback.sql` explicitly drop known legacy policies and dynamically query `pg_policy` to drop any remaining unexpected or ad-hoc policies, logging dropped policies with `RAISE NOTICE`.

### 5. Rigorous `team_directory` Preflight Validation
- Step 0 inspects `pg_class.relkind` to reject ordinary tables, partitioned tables, foreign tables, or materialized views.
- Verifies prerequisite source columns exist in `public.team_members`.
- For existing views, validates the exact 7-column projection (`id`, `name`, `role`, `location`, `image`, `description`, `status`), ordinal positions, data type compatibility against `public.team_members`, and verifies that sensitive columns (`salary`, `email`) are absent.
- Strictly avoids `DROP ... CASCADE` to protect downstream dependencies.

### 6. Security-Conscious Rollback Authorization Model
- Replaces broad `FOR ALL` policies with distinct, bounded `SELECT`, `INSERT`, and `UPDATE` policies.
- Preserves the `public.is_active_staff()` prerequisite and branch boundaries.
- **SELECT**: Counselors see assigned/self-created records; branch managers see branch records; admins see all.
- **INSERT**: Active staff can insert unassigned records (`counselor_id IS NULL`, `created_by = auth.uid()`) for their branch; admins for any branch.
- **UPDATE**: Counselors can update *only* their own assigned records (`counselor_id = auth.uid()`), and cannot reassign tasks to other counselors or alter `created_by`. Branch managers update branch tasks.
- **DELETE**: Strictly revoked from client roles (`REVOKE DELETE ON public.follow_ups FROM PUBLIC, anon, authenticated;`).
- Pre-checks `public.team_directory` view existence before granting permissions, logging manual recovery steps if absent.

---

## Live Database Schema Considerations & Preconditions

Before executing this package in a live Supabase environment, verify the following preconditions:

1. **Target Schema & Extensions**:
   - The database must be PostgreSQL 14+ with standard Supabase extensions (`pgcrypto`, `uuid-ossp`).
   - The tables `public.profiles`, `public.team_members`, and `public.follow_ups` must exist.
2. **Column Requirements**:
   - `public.profiles` must contain: `id` (UUID), `role` (TEXT), `staff_role` (TEXT), `is_active` (BOOLEAN), `full_name` (TEXT), `branch` (TEXT).
   - `public.team_members` must contain: `id`, `name`, `role`, `location`, `image`, `description`, `email`, `status`, `joined`, `auth_user_id` (UUID), `salary` (NUMERIC/INTEGER).
3. **Primary Key on `follow_ups`**:
   - `public.follow_ups.id` must be an auto-incrementing integer (SERIAL, BIGSERIAL, or IDENTITY) or BIGINT.
   - If using a serial sequence, Step 4 grants `USAGE` to `authenticated`. If using IDENTITY columns, Check 10 reports informative status.
4. **Transaction Safety**:
   - Both `01_security_hardening.sql` and `01_security_hardening_rollback.sql` are wrapped in `BEGIN; ... COMMIT;`.
   - Any assertion failure or syntax error will trigger an automatic rollback, preventing partial or corrupt schema state.

---

## Step-by-Step Execution Guide

### Pre-Flight Verification
1. Log in to the [Supabase Cloud Dashboard](https://supabase.com/dashboard).
2. Select the target project.
3. Navigate to **SQL Editor** in the left sidebar.
4. Run Check 1 and Check 2 of `02_post_migration_verification.sql` to record the baseline state of existing policies.

### Step 1: Execute Migration
1. In the Supabase SQL Editor, click **New Query**.
2. Paste the entire contents of `01_security_hardening.sql`.
3. Review the SQL statements.
4. Click **Run** (or press `Ctrl+Enter`).
5. Confirm output displays: `Success. No rows returned` (or transaction commit confirmation).

### Step 2: Post-Migration Verification
1. Click **New Query** in the SQL Editor.
2. Paste the entire contents of `02_post_migration_verification.sql`.
3. Click **Run**.
4. Confirm all 11 diagnostic checks pass:
   - **Check 1**: Returns 0 rows (zero unexpected or vulnerable policies).
   - **Check 2**: Returns 5 rows, validating exact role array `roles = '{authenticated}'`, command, text `permissive = 'PERMISSIVE'`, and catalog presence of USING/WITH CHECK expressions. Rejects anon/public.
   - **Check 3**: Inspects catalog `relacl`/`attacl` for PUBLIC (`grantee = 0`) and effective privileges for `anon` and `authenticated`. Confirms `salary` has 0 grants and table-level `SELECT` on `team_members` is ungranted.
   - **Check 4**: Confirms zero mutations on `team_members` across table and column levels, zero mutations for `PUBLIC`/`anon`, and `DELETE` revoked on `follow_ups`.
   - **Check 5**: Returns 7 rows, confirming exact 7 columns in `public.team_directory`.
   - **Check 6**: Returns 3 rows, confirming `counselor_id`, `created_by`, `branch` extensions on `follow_ups`.
   - **Check 7**: Returns 3 rows, confirming performance indexes on `follow_ups` targeting exact columns and verified valid (`indisvalid = true`).
   - **Check 8**: Returns 3 rows, confirming SECURITY DEFINER, postgres owner, and that runtime `search_path` is *exactly empty*.
   - **Check 9**: Displays backfill record count (assigned vs unassigned triage queue).
   - **Check 10**: Confirms sequence existence and `USAGE` privilege for `authenticated`.
   - **Check 11**: Returns 3 rows, confirming `PUBLIC` (grantee = 0) and `anon` are blocked, and `authenticated` has execute privilege.

---

## Emergency Rollback Procedure & Operational Guarantees

If unexpected client application breakage occurs and rollback is authorized:

1. Open **SQL Editor** -> **New Query**.
2. Paste and run `01_security_hardening_rollback.sql`.
3. Confirm transaction commits cleanly.

### What Access is Restored:
- Active staff can query the employee directory (excluding salary).
- Active counselors can view and update their own assigned follow-up tasks.
- Active branch managers can view and update tasks within their branch.
- Active staff can submit unassigned follow-up intake records for their branch.
- Owners and administrators retain full management oversight.

### What Remains Unavailable / Protected:
- **No Unrestricted Mutations**: Table mutations on `public.team_members` remain strictly revoked.
- **No Salary Exposure**: The `salary` column remains strictly ungranted and invisible.
- **Zero Inactive or Student Access**: All access is guarded by `public.is_active_staff()`. Students and inactive accounts are completely blocked.
- **No Cross-Counselor Tampering**: Counselors cannot view, update, or reassign tasks assigned to other counselors.
- **No Client Deletions**: `DELETE` on `follow_ups` remains strictly revoked from client roles.
- **No Permissive Policy Bypasses**: Dynamic policy cleanup removes any unexpected policies.
- **Self-Contained Invariants**: `public.is_active_staff()` and `public.get_current_canonical_role()` are created inside the rollback script with pinned search_path.

### Note on Broad Emergency Access:
If an extraordinary operational crisis requires blanket triage access across all branches without assignment checks, that constitutes an administrative security risk and is **not** performed by default rollback. A separate, temporary, audited administrative script must be executed for that specific scenario.
