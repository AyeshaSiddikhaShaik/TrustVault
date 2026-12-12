# TrustVault Threat Model & Security Verification (`THREATS.md`)

This document outlines the realistic threats against **TrustVault**, how server-side controls mitigate each threat across hard gates **`G1`–`G5`**, and the concrete automated/live checks that prove each defense works.

---

## Core Design Principle: Never Trust the Client
Client-side UI states (such as hiding or disabling a Download button for `view`-only recipients) exist only for usability. Every authorization decision, permission check, revocation check, owner check, and audit log entry is enforced on the server and/or in PostgreSQL.

---

## Threat Matrix (`G1` – `G5` & Operational Vectors)

### 1. Unauthorized Document Access via ID Guessing, URL Manipulation, or Direct API Calls (`G1`)
- **Threat:** A signed-in non-owner (or unauthenticated caller) requests `/api/documents`, `/api/documents/:id/view`, `/api/documents/:id/download`, or mutates a document ID directly via API calls or URL changes to read private or unshared files.
- **Defense:**
  - Protected routes require an active server-side session (`requireAuth`) backed by PostgreSQL (`connect-pg-simple`), not client-supplied user IDs.
  - Every document request validates the ID format before querying and evaluates ownership and active share grants inside `authorizeDocumentAccess()` (`server/services/accessControl.js`).
  - Unauthenticated requests return `401`; unauthorized document access returns `403` and logs an `ACCESS_DENIED` event in `audit_logs`.
- **Proof / Test:** Verified in `server/tests/security-gates.test.js` (`npm --prefix server run test:security`) by attempting cross-user access to an unshared document and confirming `403` denial plus audit logging.

### 2. Lingering Access After Revocation (`G2`)
- **Threat:** After an owner revokes a recipient's access, the recipient reuses a prior document ID, preview/download endpoint, or cached browser response to continue viewing or downloading the file.
- **Defense:**
  - Revoking access (`POST /api/documents/:id/revoke`) immediately updates the share state in PostgreSQL so active permission resolution fails on the very next request.
  - Preview and download endpoints set `Cache-Control: no-store` and re-check active permissions on every request rather than issuing long-lived bearer tokens or trusting prior client state.
- **Proof / Test:** Verified in `server/tests/security-gates.test.js` by granting access, confirming access works, calling `/revoke`, and immediately verifying subsequent `view` and `download` attempts are rejected (`403`).

### 3. Privilege Escalation From `view` to `download` (`G3`)
- **Threat:** A recipient granted `view`-only access calls `GET /api/documents/:id/download` directly (or manipulates frontend state) to download a file they are only permitted to view.
- **Defense:**
  - `GET /api/documents/:id/view` enforces read/view permission (`Content-Disposition: inline`), while `GET /api/documents/:id/download` strictly requires `download` permission (or owner/admin rights).
  - Direct API calls to `/download` by a `view`-only user are rejected server-side with `403` and recorded as `ACCESS_DENIED`.
- **Proof / Test:** Verified in `server/tests/security-gates.test.js` by sharing a document with `view` permission, confirming preview succeeds while `/download` returns `403`.

### 4. Unauthorized Sharing, Revocation, or Deletion by Non-Owners (`G4`)
- **Threat:** A user who is not the document owner (and not an `admin`) calls `/api/documents/:id/share`, `/api/documents/:id/revoke`, or `DELETE /api/documents/:id` using another user's document ID.
- **Defense:**
  - Management actions (`share`, `revoke`, `delete`) require owner (`document.owner_id === user.id`) or `admin` status via `authorizeDocumentAccess()`.
  - Authorization runs before mutating state, returning `403` to non-owners and writing `ACCESS_DENIED` to `audit_logs`.
- **Proof / Test:** Verified in `server/tests/security-gates.test.js` by having a non-owner attempt share, revoke, and delete operations on another user's document and asserting `403` responses.

### 5. Audit Log Tampering, Deletion, or Missing Events (`G5`)
- **Threat:** An attacker or compromised application path attempts to `UPDATE` or `DELETE` rows in `audit_logs` to erase evidence of unauthorized access, revocation, or downloads, or performs security actions without generating audit records.
- **Defense:**
  - Security-relevant actions (`SIGNUP`, `LOGIN`, `LOGIN_FAILED`, `UPLOAD`, `SHARE`, `REVOKE`, `VIEW`, `DOWNLOAD`, `DELETE`, `ACCESS_DENIED`) are written through `logAudit()` (`server/services/auditLogger.js`).
  - PostgreSQL enforces immutability at the database layer via a `BEFORE UPDATE OR DELETE` trigger (`prevent_audit_log_modification()` in `server/db/schema.sql`), raising an exception if any modification or deletion is attempted.
- **Proof / Test:** Verified in `server/tests/security-gates.test.js` by asserting audit entries are created for workflows/denials and attempting SQL `UPDATE` / `DELETE` against `audit_logs` to confirm database-level rejection.

### 6. Malformed IDs, Auth Timing/Truncation Edge Cases & Upload Abuse
- **Threat:**
  - Passing non-UUID strings into `:id` routes triggers database cast errors (`22P02`) or leaks stack/SQL details.
  - Passphrases over 72 bytes are silently truncated by raw `bcrypt`, or missing-user logins respond faster than existing-user logins (account enumeration).
  - Oversized or unsafe file uploads exhaust memory or store unintended formats.
- **Defense:**
  - Strict UUID validation rejects malformed IDs cleanly (`404`) prior to SQL execution.
  - Authentication pre-hashes with SHA-256 before `bcrypt`, runs a constant-time/dummy comparison path for non-existent users, logs `LOGIN_FAILED`, and regenerates sessions (`req.session.regenerate()`) on login/signup.
  - Upload handling enforces a `10 MB` size ceiling, MIME/extension allowlisting, and computes a SHA-256 content hash (`contentSha256`).
- **Proof / Test:** Covered in `server/tests/security-gates.test.js` and documented with root-cause fixes in `PROMPTS.md`.

---


### 7. Stale Client UI Before Refresh & Embedded Browser PDF Preview Restrictions
- **Threat:**
  - A recipient window left open before a share is revoked may still display previously loaded list items until refreshed or re-fetched, or a user may mistake a stale UI list for active access.
  - Embedded browser document viewers (such as PDF rendering inside restricted/sandboxed frames in Microsoft Edge) can block visual display even when `/api/documents/:id/view` authorizes and returns `200`.
- **Defense:**
  - Server endpoints (`view`, `download`, `share`, `revoke`, `delete`) re-evaluate session auth and active database permissions on every request with `Cache-Control: no-store`, rejecting revoked or `view`-only download requests with `403` regardless of stale client UI state.
  - Any future client-side document preview enhancements (`pdfjs-dist` canvas rendering, document format handling, or refresh/polling) must continue fetching through authenticated `/api/documents/:id/view` without exposing download controls to `view`-only recipients.
- **Proof / Test:** Confirmed via live browser testing (`200` on `/api/documents/:id/view`, working `.txt` modal preview vs. Edge blocked-frame notice on PDF, and post-refresh revocation enforcement) alongside `npm --prefix server run test:security`.