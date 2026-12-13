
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

## 🛡️ Security Guarantees (G1–G5)

| Gate | Requirement | Server & Database Enforcement |
| :--- | :--- | :--- |
| **G1** | **No Unauthorised Access** | Session authentication (`requireAuth`), strict UUID validation, and central authorization in `authorizeDocumentAccess()` block unshared/unauthenticated requests (`401`/`403`) and log `ACCESS_DENIED`. |
| **G2** | **Immediate Revocation** | `POST /api/documents/:id/revoke` updates active share status in PostgreSQL immediately, pairing every subsequent check with server-side permission re-evaluation and `Cache-Control: no-store`. |
| **G3** | **Permission Enforcement** | `GET /api/documents/:id/view` serves inline previews for allowed readers, while `GET /api/documents/:id/download` requires `download` permission (or owner/admin) and blocks `view`-only escalations (`403`). |
| **G4** | **Owner-Only Control** | Share, revoke, and delete endpoints verify ownership (`owner_id`) or `admin` role before modifying state, rejecting non-owners with `403`. |
| **G5** | **Append-Only Audit Trail** | Events are written via `logAudit()` to `audit_logs`, backed by a PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`prevent_audit_log_modification()`) that prevents tampering or deletion at the database level. |

---

## 🏗️ System Architecture

### End-to-End Request & Security Flow

```text
  👤 User (Owner / Recipient)
          │
          ▼
  🌐 React + Vite Frontend
     (Auth, Workspace, Share/Revoke Modal, Audit Feed)
          │
          │ HTTP + Session Cookie (credentials: 'include')
          ▼
  🛡️ Express API
     (Helmet CSP + Session Middleware)
          │
          ▼
  ⚖️ Central Access Control
     (authorizeDocumentAccess)
          │
          ▼
  📜 Audit Logger
     (logAudit)
          │
          ▼
  🗄️ PostgreSQL / Neon DB
     (Documents, Shares, Sessions, Audit Logs)
```

---

## 🛠️ Technology Stack

| Category | Technologies |
| :--- | :--- |
| **Backend & API** | Node.js, Express, `express-session`, `connect-pg-simple`, Helmet, Multer |
| **Database & Security** | PostgreSQL (Neon), SQL Triggers, `bcrypt` + SHA-256 pre-hashing, SHA-256 content hashes |
| **Frontend** | React, Vite, CSS Design System |
| **Testing & Tooling** | Node test runner (`npm --prefix server run test:security`), Git, GitHub, VS Code |

---

## 📂 Project Structure

```text
TrustVault/
│
├── client/                         # React + Vite single-page application
│   └── src/
│       ├── api/                    # Frontend API client wrapper
│       ├── App.jsx                 # Auth, workspace, sharing/revocation, and audit UI
│       └── styles.css              # Theme tokens, split-pane auth, and workspace styles
│
├── server/
│   ├── db/
│   │   ├── schema.sql              # Tables, indexes, and append-only audit_logs trigger
│   │   ├── migrate.js              # Transactional schema & migration runner
│   │   └── pool.js                 # PostgreSQL pool configuration
│   │
│   ├── middleware/
│   │   └── requireAuth.js           # Session & admin role middleware
│   │
│   ├── routes/
│   │   ├── auth.js                 # Signup, login, logout, /me, timing & hash hardening
│   │   ├── documents.js            # Upload, view, download, share, revoke, delete
│   │   └── audit.js                # Owner-scoped and admin audit log queries
│   │
│   ├── services/
│   │   ├── accessControl.js        # Central G1–G4 authorization guard
│   │   └── auditLogger.js          # Append-only audit writer
│   │
│   ├── tests/
│   │   └── security-gates.test.js  # Live PostgreSQL G1–G5 verification suite
│   │
│   ├── app.js                      # Express middleware, routes, and SPA static serving
│   └── index.js                    # Server startup and graceful shutdown
│
├── PROMPTS.md                      # AI engineering log: issues caught, fixes & lessons
├── THREATS.md                      # Threat model, mitigations & test verification proofs
└── README.md                       # Project documentation
```

---

## ⚙️ Local Setup & Execution

### 1. Environment Configuration

Create `server/.env` (or root `.env` as configured for your environment) with your PostgreSQL connection string and session secret:

```env
PORT=4000
NODE_ENV=development
DATABASE_URL=postgresql://<user>:<password>@<host>/<dbname>?sslmode=require
SESSION_SECRET=<your-strong-secret>
CLIENT_ORIGIN=http://localhost:5173
```

### 2. Install Dependencies

```bash
npm --prefix server install
npm --prefix client install
```

### 3. Apply Database Schema

```bash
npm --prefix server run migrate
```

### 4. Build the Frontend

```bash
npm --prefix client run build
```

### 5. Start the Server

```bash
node server/index.js
```

---

## 🧪 Security Verification (G1–G5)

Run the live PostgreSQL integration test suite to verify authorization enforcement, permission boundaries, immediate revocation, owner-only controls, and append-only audit log immutability.

```bash
npm --prefix server run test:security
```

---

## 🔌 Key API Endpoints

### Authentication & Sessions

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| POST | `/api/auth/signup` | Register a new account |
| POST | `/api/auth/login` | Authenticate a user |
| POST | `/api/auth/logout` | End the current session |
| GET | `/api/auth/me` | Retrieve the current authenticated user |

**Security touchpoints:** Session regeneration, pre-hashed bcrypt verification, and `LOGIN_FAILED` auditing.

### Documents & Sharing

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| POST | `/api/documents` | Upload a document |
| GET | `/api/documents` | Retrieve owned and shared documents |
| GET | `/api/documents/:id/view` | Access an inline document preview |
| GET | `/api/documents/:id/download` | Download a document |
| POST | `/api/documents/:id/share` | Grant document access |
| POST | `/api/documents/:id/revoke` | Revoke document access |
| DELETE | `/api/documents/:id` | Delete an owned document |

### Audit Logs

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| GET | `/api/audit` | Retrieve owner-scoped and admin audit logs |

Audit queries are backed by immutable `audit_logs` storage.

---

## 🔍 Live Two-Browser Verification (G1–G5)

In addition to automated checks via `npm --prefix server run test:security`, verify end-to-end session and permission behavior across two separate browser windows (`http://localhost:4000`).

### 1. Private-by-Default Upload (G1)

- Sign in as **User A (Owner)** in Window 1.
- Upload a document.
- Confirm it appears under *Owned documents* for User A.
- Sign in as **User B (Recipient)** in Window 2.
- Confirm the document is not accessible to User B under *Shared with me*.

### 2. View-Only Share & Download Boundary (G3)

- Share the document from User A with User B using `view` permission.
- Refresh/re-fetch Window 2 to confirm the file appears under *Shared with me*.
- Open the document in View mode (e.g., plain-text `.txt` preview with `200` on `/api/documents/:id/view`).
- Verify that User B cannot download the document through the direct download API.

### 3. Revocation Enforcement (G2)

- Revoke User B's access in Window 1.
- Refresh/re-fetch Window 2.
- Confirm access is removed.
- Verify that subsequent `/view` or `/download` requests return `403`.

### 4. Owner Controls & Audit Trail (G4, G5)

- Confirm non-owners cannot share, revoke, or delete another user's document.
- Check the Audit Trail to verify recorded events.
- Verify append-only audit log immutability.

---

## 📚 Additional Engineering Documentation

| File | Description |
| :--- | :--- |
| [`THREATS.md`](THREATS.md) | Threat scenarios, attack surfaces, server-side defenses, and test verification proofs. |
| [`PROMPTS.md`](PROMPTS.md) | Honest log of AI-assisted development flaws identified, fixed, and verified. |

---

## 🔐 Security Philosophy

TrustVault follows one central principle:

> **Never trust the client. Verify every permission on the server. Record every security-critical action.**

Documents remain private by default, permissions are enforced on every access request, revocation removes access immediately, and audit records preserve an accountable history of document activity.

**TrustVault — Secure Access. Verified Actions. Lasting Trust.**
