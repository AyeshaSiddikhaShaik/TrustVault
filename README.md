# TrustVault

**Confidential Document Sharing with Server-Enforced Access Control, Immediate Revocation, and Tamper-Evident Audit Logging.**

TrustVault is a full-stack security-focused document vault built with **Node.js, Express, PostgreSQL, and React**. Unlike systems that rely on hiding UI buttons or trusting client-provided parameters, TrustVault enforces every authorization rule on the server before serving metadata or file bytes, cuts off revoked access immediately across every route, and records all actions and denials in a database-protected append-only audit trail.

---

## Core Security Guarantees (`G1` – `G5`)

| Gate | Guarantee | How TrustVault Enforces It |
| :--- | :--- | :--- |
| **G1** | **No Unauthorised Access** | Documents are **private by default**. Every read, view, download, share, revoke, and delete request passes through `authorizeDocumentAccess()` (`server/services/accessControl.js`) on the server after strict RFC-4122 UUID validation. Unshared users receive `403` and an `ACCESS_DENIED` audit entry. |
| **G2** | **Immediate Revocation** | Revoking a user (`POST /api/documents/:id/revoke`) marks the active grant revoked in PostgreSQL immediately. Subsequent requests via any document ID, preview path, or download path fail instantaneously (`403`), paired with `Cache-Control: no-store`. |
| **G3** | **Permission Levels Enforced** | Shares grant explicit `view` or `download` permissions. Recipients with `view` permission can preview via `GET /api/documents/:id/view` (`Content-Disposition: inline`), while `GET /api/documents/:id/download` is blocked server-side (`403`). |
| **G4** | **Owner-Only Control** | Only the document's `owner_id` (or an `admin`) can share, revoke, or soft-delete a document (`manage` action). Non-owners attempting mutation endpoints receive `403` before payload side effects occur. |
| **G5** | **Complete, Tamper-Evident Audit Trail** | Every security-relevant action (`SIGNUP`, `LOGIN`, `LOGIN_FAILED`, `UPLOAD`, `SHARE`, `REVOKE`, `VIEW`, `DOWNLOAD`, `DELETE`, `ACCESS_DENIED`) is written to `audit_logs`. A PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`prevent_audit_log_modification()`) blocks edits or deletions at the database layer. |

---

## Architecture & Tech Stack

- **Backend:** Node.js, Express (CommonJS), Helmet (strict CSP), `express-session` with PostgreSQL session store (`connect-pg-simple`), Multer memory upload validation (`10 MB` ceiling, MIME/extension allowlist, SHA-256 content hashing).
- **Database:** PostgreSQL (Neon cloud PostgreSQL over TLS) with relational constraints, partial unique active-share indexes, and trigger-enforced append-only `audit_logs`.
- **Frontend:** React + Vite single-page application (`client/`) served cleanly by Express in production, featuring a **Secure Workspace**, **Access Management** modal with confirmation prompts, and an **Integrity & Audit Center**.

```text
TrustVault/
├── client/                  # React + Vite frontend (Secure Workspace, Access Control, Audit Trail)
├── server/
│   ├── db/
│   │   ├── schema.sql       # Relational tables, indexes, and append-only audit trigger
│   │   ├── migrate.js       # Transactional schema migration runner
│   │   └── pool.js          # PostgreSQL connection pool
│   ├── middleware/
│   │   └── requireAuth.js   # Server-side session & admin role enforcement
│   ├── routes/
│   │   ├── auth.js          # SHA-256 + bcrypt auth, timing-safe login, session regeneration
│   │   ├── documents.js     # Private upload, sandboxed view/download, share, revoke, soft delete
│   │   └── audit.js         # Owner-scoped & admin audit log query API
│   ├── services/
│   │   ├── accessControl.js # Central G1–G4 authorization policy boundary
│   │   └── auditLogger.js   # Append-only audit event writer
│   ├── tests/
│   │   └── security-gates.test.js # Live PostgreSQL G1–G5 integration test suite
│   ├── app.js               # Express app, Helmet CSP, CORS, routes, and SPA static serving
│   └── index.js             # HTTP server entrypoint and graceful shutdown
├── PROMPTS.md               # Honest AI engineering log (issues caught, fixes, lessons)
├── THREATS.md               # Threat model, server defenses, and test verification
└── README.md                # Project overview, setup, and verification guide
