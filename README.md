# 🛡️ TrustVault

![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon%20DB-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/React-Vite-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![Security](https://img.shields.io/badge/Security%20Gates-G1%E2%80%93G5-0EA5E9?style=for-the-badge)

> **Server-Enforced Confidential Document Sharing, Immediate Access Revocation, and Tamper-Evident Audit Logging.**

---

## 🚀 Project Overview

Sharing sensitive documents—contracts, financial records, offers, or internal specs—often breaks down when access control is handled loosely on the client or when revoking permissions leaves lingering access behind.

**TrustVault** is a full-stack confidential document-sharing application built with **Node.js, Express, PostgreSQL, and React**. Every sensitive file starts **private by default**, permissions are enforced on the server rather than trusted from client state, revoking access cuts off entry immediately, and security-critical actions are recorded in a database-protected append-only audit trail.

Designed with both **security engineering rigor** and **clean usability**, TrustVault makes it easy for document owners to upload files, grant scoped `view` or `download` access, revoke access on demand, and inspect every event in a clear audit feed.

---

## ✨ Key Highlights & Capabilities

- 🔒 **Private by Default:** Uploaded documents belong strictly to their owner until explicitly shared.
- ⚡ **Instant Revocation (`G2`):** Revoking a recipient's share immediately blocks subsequent view and download attempts across endpoints.
- 🎯 **Granular `view` vs. `download` Enforcement (`G3`):** Recipients granted `view` access can preview inline without being able to download via direct API calls.
- 👑 **Owner-Only Mutations (`G4`):** Sharing, revoking, and deleting are restricted to the document owner (or admin) on the server.
- 📜 **Append-Only Audit Trail (`G5`):** Logs authentication, uploads, shares, revocations, views, downloads, deletions, and access denials with database-level immutability protection.
- 💻 **Clean Split-Pane Auth & Workspace UI:** Includes account creation with optional display name, clear upload readiness hints, confirmation prompts before revoking/deleting, and filterable audit history.

---

## 🛡️ Security Guarantees (`G1` – `G5`)

| Gate | Requirement | Server & Database Enforcement |
| :--- | :--- | :--- |
| **G1** | **No Unauthorised Access** | Session authentication (`requireAuth`), strict UUID validation, and central authorization in `authorizeDocumentAccess()` block unshared/unauthenticated requests (`401`/`403`) and log `ACCESS_DENIED`. |
| **G2** | **Immediate Revocation** | `POST /api/documents/:id/revoke` updates active share status in PostgreSQL immediately, pairing every subsequent check with server-side permission re-evaluation and `Cache-Control: no-store`. |
| **G3** | **Permission Enforcement** | `GET /api/documents/:id/view` serves inline previews for allowed readers, while `GET /api/documents/:id/download` requires `download` permission (or owner/admin) and blocks `view`-only escalations (`403`). |
| **G4** | **Owner-Only Control** | Share, revoke, and delete endpoints verify ownership (`owner_id`) or `admin` role before modifying state, rejecting non-owners with `403`. |
| **G5** | **Append-Only Audit Trail** | Events are written via `logAudit()` to `audit_logs`, backed by a PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`prevent_audit_log_modification()`) that prevents tampering or deletion at the database level. |

---

## 🔄 End-to-End Request & Security Flow

```text
  👤 User (Owner / Recipient)
          │
          ▼
  🌐 React + Vite Frontend (Auth, Workspace, Share/Revoke Modal, Audit Feed)
          │  HTTP + Session Cookie (credentials: 'include')
          ▼
  🛡️ Express API + Helmet CSP + Session Middleware (connect-pg-simple)
          │
          ▼
  ⚖️ Central Access Control (authorizeDocumentAccess) & Audit Logger (logAudit)


  ## 🛠️ Tech Stack

| Category | Technologies |
| :--- | :--- |
| **Backend & API** | Node.js, Express, `express-session`, `connect-pg-simple`, Helmet, Multer |
| **Database & Security** | PostgreSQL (Neon), SQL Triggers, `bcrypt` + SHA-256 pre-hashing, SHA-256 content hashes |
| **Frontend** | React, Vite, CSS Design System |
| **Testing & Tooling** | Node test runner (`npm --prefix server run test:security`), Git, GitHub, VS Code |

📂 Project Structure
TrustVault/
├── client/                      # React + Vite single-page application
│   └── src/
│       ├── api/                 # Frontend API client wrapper
│       ├── App.jsx              # Auth, workspace, sharing/revocation, and audit UI
│       └── styles.css           # Theme tokens, split-pane auth, and workspace styles
├── server/
│   ├── db/
│   │   ├── schema.sql           # Tables, indexes, and append-only audit_logs trigger
│   │   ├── migrate.js           # Transactional schema & migration runner
│   │   └── pool.js              # PostgreSQL pool configuration
│   ├── middleware/
│   │   └── requireAuth.js       # Session & admin role middleware
│   ├── routes/
│   │   ├── auth.js              # Signup, login, logout, /me, timing & hash hardening
│   │   ├── documents.js         # Upload, view, download, share, revoke, delete
│   │   └── audit.js             # Owner-scoped and admin audit log queries
│   ├── services/
│   │   ├── accessControl.js     # Central G1–G4 authorization guard
│   │   └── auditLogger.js       # Append-only audit writer
│   ├── tests/
│   │   └── security-gates.test.js # Live PostgreSQL G1–G5 verification suite
│   ├── app.js                   # Express middleware, routes, and SPA static serving
│   └── index.js                 # Server startup and graceful shutdown
├── PROMPTS.md                   # AI engineering log: issues caught, fixes & lessons
├── THREATS.md                   # Threat model, mitigations & test verification proofs
└── README.md                    # Project documentation



⚙️ Local Setup & Execution
1. Environment Configuration
Create server/.env (or root .env as configured for your environment) with your PostgreSQL connection string and session secret:

PORT=4000
NODE_ENV=development
DATABASE_URL=postgresql://<user>:<password>@<host>/<dbname>?sslmode=require
SESSION_SECRET=<your-strong-secret>
CLIENT_ORIGIN=http://localhost:5173


2. Install Dependencies & Apply Schema
npm --prefix server install
npm --prefix client install
npm --prefix server run migrate

3. Build Frontend & Run Server
npm --prefix client run build
node server/index.js

🧪 Running Security Verification (G1 – G5)
Run the live PostgreSQL integration test suite to verify authorization enforcement, permission boundaries, immediate revocation, owner-only controls, and append-only audit log immutability:
npm --prefix server run test:security

📌 Key Endpoints & Security Touchpoints
Auth & Sessions: POST /api/auth/signup, POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me (session regeneration, pre-hashed bcrypt verification, and LOGIN_FAILED auditing).

Documents & Sharing: POST /api/documents, GET /api/documents, GET /api/documents/:id/view, GET /api/documents/:id/download, POST /api/documents/:id/share, POST /api/documents/:id/revoke, DELETE /api/documents/:id.

Audit Logs: GET /api/audit (owner-scoped and admin visibility backed by immutable audit_logs storage).

📚 Additional Engineering Docs
THREATS.md — Threat scenarios, attack surfaces, server-side defenses, and test verification proofs.

PROMPTS.md — Honest log of AI-assisted development flaws identified, fixed, and verified.

## Live Two-Browser Verification (`G1`–`G5`)

In addition to automated checks via `npm --prefix server run test:security`, verify end-to-end session and permission behavior across two separate browser windows (`http://localhost:4000`):

1. **Private-by-Default Upload (`G1`):** Sign in as **User A (Owner)** in Window 1 and upload a document. Confirm it appears under *Owned documents* for User A and is not visible under *Shared with me* for **User B (Recipient)** in Window 2.
2. **View-Only Share & Download Boundary (`G3`):** Share the document from User A with User B using `view` permission. Refresh/re-fetch Window 2 to confirm the file appears under *Shared with me*, opens in **View** (e.g., plain-text `.txt` preview with `200` on `/api/documents/:id/view`), and does not permit downloading for a `view`-only user.
3. **Revocation Enforcement (`G2`):** Revoke User B's access in Window 1, then refresh/re-fetch Window 2 and confirm access is removed (`403` on subsequent `/view` or `/download` requests).
4. **Owner Controls & Audit Trail (`G4`, `G5`):** Confirm non-owners cannot manage or delete another user's document, and check **Audit Trail** to verify recorded events and append-only immutability.
