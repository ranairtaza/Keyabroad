# KeyAbroad 2.0 — Admin Functionality Registry

| Route | Feature | Expected Behavior | Status |
|---|---|---|---|
| `/` | Dashboard Overview | 4 KPI cards (`Total Students`, `Total Leads`, `Active Applications`, `Visas Approved`), Live Activity, Pending Follow-ups | PASS (Typecheck/Lint) |
| `/database` | Student Database | Auto-unique `STU-XXXX`, Target Bands, Walk-In QR modal, single/bulk delete via `/api/students/delete` | PASS (Typecheck/Lint) |
| `/master-records` | Master Records | Excel import/export, `parseValidDate`, single `Follow Up` + `Comments`, `.range(0, 4999)` | PASS (Typecheck/Lint) |
| `/leads` | Leads Management | `enquiries` list, filters, export, `ConfirmDialog` delete | PASS (Typecheck/Lint) |
| `/pipeline` | Admissions Pipeline | Stage updates, `ConfirmDialog` + `/api/students/delete` | PASS (Typecheck/Lint) |
| `/visas` | Visa Pipeline | Kanban columns, `ConfirmDialog` delete | PASS (Typecheck/Lint) |
| `/appointments` | Appointments | Filter/search, `ConfirmDialog` delete | PASS (Typecheck/Lint) |
| `/jobs` | Careers & Hiring | Status toggle, `ConfirmDialog` delete | PASS (Typecheck/Lint) |
| `/crm/documents` | Document Verification | Approve/Reject with `ConfirmDialog` reason prompt | PASS (Typecheck/Lint) |
| `/crm/leads`, `/crm/tasks`, `/pipeline/applications` | Legacy Redirects | Server-side `redirect()` to `/leads`, `/tasks`, `/pipeline` | PASS (Typecheck/Lint) |
| `POST /api/notify` | Email & WhatsApp | Sends via Resend/Twilio or returns `503` if unconfigured | BLOCKED (needs `RESEND_API_KEY` / Twilio env vars in Vercel) |
| `apps/admin` E2E | Playwright Browser Suite | Full authenticated browser CRUD & responsive checks | NOT TESTED (no local `.env.local` / live test creds) |
