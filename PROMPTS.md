# Prompts & AI Engineering Log — TrustVault

This log documents how GitHub Copilot was used during the development of **TrustVault** (Node.js, Express, PostgreSQL on Neon), focusing on the real security gaps, edge cases, and verification blind spots caught during code review, the exact fixes implemented, and the engineering lessons learned across security hard gates (`G1`–`G5`).

---

## Issue 1: `bcrypt` 72-Byte Input Truncation & Account Enumeration Timing Leaks

* **Affected features:** User registration (`POST /api/auth/signup`), login (`POST /api/auth/login`), and session lifecycle management.
* **What the AI got wrong:**
  1. Initial authentication validation allowed passwords up to 128 characters, yet passed raw passwords directly into `bcrypt.hash` and `bcrypt.compare`—unaware that `bcrypt` silently truncates inputs beyond 72 bytes.
  2. When a login request arrived for an email address not found in `users`, early auth logic skipped `bcrypt.compare` completely, creating a measurable latency difference between registered and unregistered accounts.
  3. Failed login attempts initially returned a `401` response without recording the attempted email and request metadata in `audit_logs`.
* **Why this was a problem:** Two distinct passphrases sharing the same first 72 bytes would collide under raw `bcrypt`, attackers could enumerate valid user emails via response-time analysis, and unlogged failed logins leave brute-force probes invisible in the audit trail.
* **What I changed:**
  * Added deterministic SHA-256 pre-hashing (`crypto.createHash('sha256')`) before `bcrypt` (cost factor 12) in `server/routes/auth.js` so full passphrase entropy up to 128 characters is preserved without hitting `bcrypt`'s 72-byte ceiling.
  * Added a precomputed dummy `bcrypt` hash comparison whenever `SELECT ... FROM users` returns zero rows, equalizing response timing and returning a uniform `401 Invalid email or password` response.
  * Wired `logAudit()` on every failed login (`LOGIN_FAILED`) with the normalized target email, client IP, and `User-Agent`, and enforced `req.session.regenerate()` on signup and login before binding `{ userId, email, role }`.
* **Engineering lesson:** Security-critical authentication flows must be reviewed for cryptographic boundary limits (such as `bcrypt`'s 72-byte ceiling) and side-channel timing leaks, not just happy-path behavior.

---

## Issue 2: Malformed Document IDs Triggering SQL Cast Errors & Missing Denial Logs

* **Affected features:** Central authorization guard (`server/services/accessControl.js`) and protected document endpoints (`view`, `download`, `share`, `revoke`, `delete`).
* **What the AI got wrong:**
  1. Passing an arbitrary non-UUID string (such as `/api/documents/not-a-uuid/view`) directly into a parameterized PostgreSQL `WHERE id = $1::uuid` query caused PostgreSQL to throw a `22P02` invalid input syntax error instead of failing cleanly at the application boundary.
  2. Early endpoint sketches checked permissions inline per route and returned `403` without consistently writing `ACCESS_DENIED` events to `audit_logs`.
* **Why this was a problem:** Uncaught SQL type-cast errors surface as `500 Internal Server Error` responses that leak database driver details, while unlogged `403` rejections hide unauthorized access attempts from the audit trail (`G5`).
* **What I changed:**
  * Added strict RFC-4122 UUID format validation (`UUID_REGEX`) at the entry of `authorizeDocumentAccess()` in `server/services/accessControl.js` so malformed IDs fail fast with a clean `404 Document not found` before executing any SQL query.
  * Routed every document operation (`view`, `download`, `share`, `revoke`, `delete`) through `authorizeDocumentAccess()` as the single server-side source of truth for `G1`–`G4`.
  * Standardized rejection handling so every `403` / `404` authorization denial writes an `ACCESS_DENIED` entry via `logAudit()` with `actor_user_id`, `document_id`, denial reason, IP address, and `User-Agent`.
* **Engineering lesson:** Authorization invariants (`G1`–`G4`) belong in one strictly validated server-side policy boundary that sanitizes identifiers before querying the database and records every denial (`G5`).

---

## Issue 3: In-Memory Mocked Verification vs. Live PostgreSQL Append-Only Trigger Enforcement

* **Affected features:** Database schema (`server/db/schema.sql`), migration runner (`server/db/migrate.js`), and tamper-evident audit logging (`G5`).
* **What the AI got wrong:**
  1. During initial verification of the audit and auth modules, the AI generated in-memory `Map` and array stubs for `pool.query` and `pool.connect` because no local `psql` binary was installed.
  2. Mocked query handlers passed `INSERT INTO audit_logs` assertions without ever executing PostgreSQL triggers, foreign-key references, `CHECK` constraints, or real transactional rollbacks (`BEGIN` / `COMMIT` / `ROLLBACK`).
  3. Initial connection pool configuration assumed a local unencrypted socket without accounting for cloud PostgreSQL SSL requirements.
* **Why this was a problem:** A passing mocked test verifies JavaScript branching, not database-enforced invariants. Without testing against a real PostgreSQL instance, there is no proof that `UPDATE` or `DELETE` on `audit_logs` is actually blocked by `prevent_audit_log_modification()` or that `connect-pg-simple` session persistence works under real SQL types.
* **What I changed:**
  * Provisioned a live cloud PostgreSQL database on Neon and configured `server/db/pool.js` and `.env` (excluded from Git via `.gitignore`) to connect securely over SSL.
  * Executed `npm run migrate` (`server/db/migrate.js`) inside an atomic transaction to deploy `users`, `documents`, `document_shares`, `audit_logs`, `session`, and the `BEFORE UPDATE OR DELETE ON audit_logs` trigger on live PostgreSQL.
  * Separated fast unit/route checks from live PostgreSQL integration tests so database-level immutability (`G5`) and transactional revocation (`G2`) are verified directly against the real SQL engine.
* **Engineering lesson:** Mocked tests validate application logic, but database-enforced security guarantees like append-only triggers and transaction isolation must always be verified against a real PostgreSQL engine.
---

## Issue 4: Response-Shape Mismatch, Auth-Before-Validation Ordering & `pg` SSL Warning During Live Verification

* **Affected features:** Audit log query endpoint (`GET /api/audit`), document mutation routes (`POST /api/documents/:id/revoke`), live integration tests (`server/tests/security-gates.test.js`), and PostgreSQL SSL connection configuration (`server/db/pool.js`).
* **What the AI got wrong:**
  1. When writing `GET /api/audit`, the AI chose `{ auditLogs: result.rows }` as the JSON wrapper, whereas a first-pass verification assertion checked `logs` / `entries` / root array without inspecting `audit.js` first.
  2. While writing the integration test, I initially expected a non-owner calling `/revoke` with a non-UUID string to return `400`, overlooking that `authorize(req, res, 'manage')` runs before payload validation—returning `403` to non-owners as required by `G4`.
  3. Connecting to Neon PostgreSQL with `pg` on a modern Node runtime surfaced a `pg-connection-string` warning regarding `sslmode=require` alias behavior vs. explicit `sslmode=verify-full`.
* **Why this was a problem:** Mismatched response keys break API consumers or tests, and silent SSL mode warnings indicate upcoming driver behavior changes in `pg` / `pg-connection-string` that affect production TLS verification.
* **What I changed:**
  * Verified `{ auditLogs }` as the response contract in `server/routes/audit.js`, updated the integration test to check `403` for non-owner revoke and `400` for owner malformed `targetUserId`, and added `npm --prefix server run test:security` (`server/tests/security-gates.test.js`).
  * Audited the `pg` SSL mode warning against Neon's TLS setup so production connection strings (`sslmode=verify-full` where supported) and session cookies are verified before deployment.
* **Engineering lesson:** Always verify exact API response contracts against source code, respect authorization-before-validation ordering in security tests, and test against real cloud PostgreSQL—not just mocks.


---

## Issue 5: CSP Blob/Font Blocking, Disabled Upload Feedback & Signup Schema Alignment

- **Affected features:** Express Content-Security-Policy (`server/app.js`), document preview & upload workflow (`client/src/App.jsx`), and user registration schema (`server/db/schema.sql`, `server/routes/auth.js`, `server/middleware/requireAuth.js`).
- **What the AI got wrong:**
  1. Initial Helmet CSP directives in `server/app.js` omitted `blob:` sources for `frame-src` / `img-src` / `object-src` and external stylesheet/font allowances needed by the React SPA, which would block sandboxed `URL.createObjectURL()` document previews in the browser.
  2. In the first frontend pass, the **Secure document** upload button stayed silently disabled (`cursor: not-allowed`) whenever a user selected a file without first typing a document title, giving no inline hint explaining why submission was blocked, while empty placeholder boxes appeared before any upload existed.
  3. The initial signup UI only captured `email` and `password`, and when adding a **Full Name** field for new accounts, the database `users` table lacked a `name` column—requiring an idempotent `ALTER TABLE users ADD COLUMN IF NOT EXISTS name` migration so existing signup requests without a name remain backward-compatible.
- **Why this was a problem:** Restrictive CSP rules break in-browser document viewing (`G3`), silent disabled controls confuse users during upload, and unmigrated schema changes break live database tests (`G1`–`G5`).
- **What I changed:**
  - Updated `server/app.js` CSP directives (`blob:` preview support and single-origin `client/dist` static serving) and kept `server/index.js` graceful shutdown intact.
  - Added an idempotent nullable `name` column to `users` in `server/db/schema.sql`, propagated `name` safely through `POST /api/auth/signup` and `requireAuth.js` (`GET /api/auth/me`) without breaking omitted-name callers, and re-ran `npm --prefix server run migrate` and `npm --prefix server run test:security`.
  - Refined `client/src/` with explicit ownership/permission badges (`OWNER`, `PRIVATE`, `SHARED`, `VIEW`, `DOWNLOAD`), inline upload readiness hints, confirmation prompts before revoking or deleting, plain-English audit summaries, and real post-upload `contentSha256` feedback.
- **Engineering lesson:** Frontend and server hardening must be verified together—CSP rules, database migrations, and clear user-facing validation all directly affect security usability and test reliability.

---

## Issue 6: Markdown Fence Formatting in `THREATS.md` & Live Two-User Walkthrough Prep

- **Affected features:** Threat model documentation (`THREATS.md`) and end-to-end browser/API verification workflow (`server/tests/security-gates.test.js` + `http://localhost:4000`).
- **What the AI got wrong:**
  1. In the initial `THREATS.md` verification snippet, the command fence used single quotes (`'''bash`) instead of triple backticks (` ```bash `), breaking Markdown code block rendering.
  2. Relying solely on automated security scripts without walking through a live two-user browser session (`owner` vs. `recipient` across `view`, `download`, `revoke`, `delete`, and `audit`) can miss subtle UI state or session-refresh edge cases.
- **Why this was a problem:** Broken Markdown formatting makes evaluator documentation harder to scan, and unverified browser flows risk overlooking real-world session or UI edge cases before submission.
- **What I changed:**
  - Fixed the `THREATS.md` code fence to standard triple-backtick `bash` formatting and aligned `README.md` with current repository structure and setup steps.
  - Verified the live server/database environment (`node server/index.js` + `npm --prefix server run test:security`) ahead of full two-browser end-to-end walkthroughs.
- **Engineering lesson:** Documentation accuracy, clean formatting, and live multi-user browser checks should be treated as first-class verification steps alongside automated security tests.


---

## Issue 7: Cross-Window UI Sync Timing, Edge Embedded PDF Frame Blocking & Copilot Credit Limit

- **Affected features:** Two-browser sharing/revocation flow (`Shared with me` / `My documents` view state), inline document preview modal (`View`), and AI-assisted frontend iteration (`client/src/`).
- **What the AI got wrong:**
  1. Earlier frontend instructions treated multi-user UI updates as immediate across windows without highlighting that a recipient browser window currently sitting on a loaded page does not automatically push or re-fetch newly shared or revoked items until refreshed or re-queried.
  2. When testing inline preview in Microsoft Edge, plain-text (`.txt`) files rendered cleanly in the modal with `200` responses in the Network tab, whereas PDF preview inside the modal hit Edge's embedded/sandboxed frame block (`"This page has been blocked by Microsoft Edge"`) despite `/api/documents/:id/view` returning `200`.
  3. An attempted Copilot agent pass on frontend preview/refresh scoping hit the monthly Copilot credit limit mid-run before completing or verifying all proposed `client/` changes.
- **Why this was a problem:** Assuming live cross-tab updates without a refresh/re-fetch causes confusion during two-window testing, embedded PDF frame blocking hides PDF content in Edge even when backend authorization succeeds, and hitting an AI credit cap mid-edit risks leaving partial or unverified changes if committed blindly.
- **What I changed:**
  - Verified live two-window behavior (`view`-only restricting download, revocation removing access after refresh, and `200` responses on `/view` with `.txt` rendering cleanly while isolating Edge PDF frame blocking to client preview rendering).
  - Checked repository state via `git status` and kept commits scoped to verified documentation rather than pushing unverified edits after the Copilot credit limit stop.
- **Engineering lesson:** Separate verified backend behavior (`200`/`403` responses and `G1`–`G5` tests) from browser rendering quirks and UI refresh timing, and never commit unverified edits when an assistant stops mid-task.

---

## Issue 8: Static `mammoth` Bundling, Staggered Unlock Motion & Persistent Image Preview Decode Failures

- **Affected features:** Document preview modal (`client/src/App.jsx`), authentication unlock transition and workspace styling (`client/src/styles.css`), and `G1`–`G5` security gate boundary.
- **What the AI got wrong:**
  1. Early frontend edits treated `server/` as strictly read-only while attempting client-side `Blob` / `URL.createObjectURL` changes for images (`PNG` / `JPG` / `JPEG` / `WEBP`) without verifying live browser decoding against actual uploaded files—leaving `"Image preview unavailable — The browser could not decode this image"` appearing on image previews while `.docx` and `.pdf` paths were still being stabilized.
  2. When asked to make `view`-only shared files downloadable later, initial framing treated permission changes generically rather than scoping them to the **document owner's** active recipient list on an owned document while keeping `G3` server enforcement intact.
- **Why this was a problem:** Image previews kept failing in the browser even when `.docx` rendering improved, and any shortcut that bypassed server-side `view` vs. `download` checks or touched `G1`–`G5` logic without re-testing would risk failing a hard gate.
- **What I changed:**
  - Kept `client/` changes aligned with server-authoritative permission state, added a skippable post-login unlock flow and reduced-motion (`prefers-reduced-motion: reduce`) support, and statically bundled `mammoth` for `.docx` previews.
  - Re-ran `npm --prefix client run build` and `npm --prefix server run test:security` to verify `G1`–`G5` remained green while isolating the persistent image decode issue.
- **Engineering lesson:** Never assume a `Blob` / object-URL fix works until a real image file is loaded in a live browser session, and always keep permission upgrades scoped to the document owner and enforced by the server.

---

## Issue 9: Cards, Active Share Feedback, Watermarks, SHA-256, Expiry, Audit Chain & Owner Alerts

- **Affected features:** Document cards, Share/Revoke dialog, delete confirmation, empty states, header/footer (`client/src/App.jsx`, `client/src/styles.css`, `client/src/api/vaultApi.js`), and additive server support (`server/db/schema.sql`, `server/db/migrate.js`, `server/routes/documents.js`, `server/services/accessControl.js`, `server/services/auditLogger.js`, `server/routes/audit.js`, `server/tests/security-gates.test.js`).
- **What the AI got wrong:**
  1. Initial assumptions around grant expiration and audit chain verification could not rely on existing columns or hashes because the initial schema had no grant expiry field and `audit_logs` relied on a database trigger blocking `UPDATE`/`DELETE` rather than an explicit hash chain.
  2. Upload handling initially rejected `.xlsx` files and certain PDF MIME/extension variations, and the login screen still used rotating rings rather than a document/cryptographic vault motif.
  3. Owner activity alerts needed a clear explanation of "Mark read" so read/dismissed alert state in the browser is not confused with mutating or deleting the immutable `audit_logs` ledger.
- **Why this was a problem:** Missing expiry enforcement on the server leaves temporary grants active past their intended window, unsupported file extensions/MIME variants block legitimate uploads, and ambiguous UI controls can confuse users or evaluators about audit immutability.
- **What I changed:**
  - Added server-checked grant expiration (`expires_at`) in `documents.js` and `accessControl.js` (excluding expired grants from active access/listings and preserving existing expiry on permission upgrades), plus an append-only SHA-256 audit hash chain with migration/backfill and a verification endpoint in `auditLogger.js` and `audit.js`.
  - Added preview attribution watermarks (`CONFIDENTIAL — <email>`, explicitly noted as deterrence rather than DRM), SHA-256 fingerprint comparison against upload metadata, owner activity notifications with clear "Mark read" scope notes, deliberate delete confirmation, clearer empty states, refined header/footer, and a reduced-motion-aware login vault animation with scan motion.
  - Expanded upload validation to support `.xlsx`, `.gif`, and common PDF MIME aliases within the 10 MiB limit, and verified with `npm --prefix client run build`, `npm --prefix server run migrate`, and `npm --prefix server run test:security`.
- **Engineering lesson:** Extend the backend only additively when a feature truly requires server enforcement or verification, re-run migrations and `G1`–`G5` security tests after every server change, and keep UI labels explicit about what is server-enforced versus browser-local.