# KeyAbroad 2.0 — Admin Dashboard Functionality Audit

Branch: `security/admin-panel-remediation`  
Scope: `apps/admin`

## Confirmed Findings & Classifications

| ID | Area | Location | Issue | Severity | Status |
|---|---|---|---|---|---|
| AUD-01 | Notifications | `apps/admin/src/app/api/notify/route.ts` | Resend (email) and Twilio (WhatsApp) were commented out; route returned `200 success: true` in simulation mode. | Critical | Fixed (honest `503`/`502`/`200` delivery status via Resend & Twilio REST APIs) |
| AUD-02 | RBAC / Team | `apps/admin/src/app/api/team/resign/route.ts`, `update-profile/route.ts` | `operations head` was blocked (`403`) and `SUPABASE_SECRET_KEY` fallback was missing. | High | Fixed (`requireAnyRole(['owner', 'admin', 'operations head'])` + dual key fallback) |
| AUD-03 | Student Delete | `apps/admin/src/app/database/page.tsx`, `master-records/page.tsx`, `pipeline/page.tsx` | Client-side `anon` deletes failed under RLS; `window.confirm` caused 1,816ms INP block. | High | Fixed (`POST /api/students/delete` + non-blocking `ConfirmDialog`) |
| AUD-04 | Blocking Dialogs | `appointments`, `jobs`, `leads`, `pipeline`, `visas`, `crm/documents` | Synchronous `window.confirm` / `window.prompt` blocked UI thread. | High | Fixed (shared `ConfirmDialog` component) |
| AUD-05 | Master Records | `apps/admin/src/app/master-records/page.tsx` | 1970 date parsing bug, duplicate `Follow Up` column, missing `Comments`, 1,000-row cap. | High | Fixed (`parseValidDate`, `getRecordDate`, `.range(0, 4999)`, `Total Records` badge) |
| AUD-06 | Student Database | `apps/admin/src/app/database/page.tsx` | Static `STU-NEW` ticket, hidden Target Bands for Admissions, missing Walk-In QR modal. | High | Fixed (auto-unique `STU-XXXX`, always-visible Target Bands, Walk-In QR modal) |
| AUD-07 | Connection Leaks | `apps/admin/src/lib/auth/client.ts`, `legacy.ts`, `RoleContext.tsx`, `Header.tsx` | Multiple browser Supabase clients & unstable effect dependencies. | High | Fixed (browser singleton + stabilized effects + visibility-aware polling) |
| AUD-08 | Duplicate Routes | `crm/leads`, `crm/tasks`, `pipeline/applications` | Orphaned duplicate pages alongside `/leads`, `/tasks`, `/pipeline`. | Medium | Fixed (server `redirect()` to canonical routes) |
| AUD-09 | Error Boundaries | `apps/admin/src/app/` | Missing `loading.tsx`, `error.tsx`, and `not-found.tsx`. | Medium | Fixed (created all three) |
| AUD-10 | Image Optimization | `blogs`, `database`, `login`, `receipt/[id]`, `settings`, `Sidebar` | 7 ESLint `@next/next/no-img-element` warnings. | Low | Open (non-blocking warnings) |
