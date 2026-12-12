# TANJIL CYBER IDENTITY V2.5 — Professional Edition

A Node.js + Express + PostgreSQL skill community with member portfolios, learning guides, a real-time Messenger, skill assessments, project challenges, achievements, a leaderboard and a protected Platform Owner workspace.

> This is a deployable application source release, not a hosted service. A PostgreSQL database and deployment environment variables are required before it can run. The source has passed static and syntax checks in this release; no live Render account or production database was available for end-to-end testing.

## What's included

### Public experience and visual system
- Responsive cyber identity homepage with local SVG illustration assets and skill-category artwork. Artwork is bundled in `public/assets/`; no external image host is required for the hero/category visuals.
- Public skill learning guides for video editing, graphic design, web development, digital art, gaming, music/audio, digital marketing and software/automation, plus the existing extra skill tracks.
- Five persistent themes: Dark, Light, AMOLED, Cyber Blue and Neon Purple.
- Desktop navigation and small-screen bottom navigation.
- Public member profiles at `/user/:username` and legacy `/u/:username`; privacy settings control public profile information and public member-ID visibility.

### Accounts and privacy
- Username/email registration and login. Passwords are stored with bcrypt hashes; ordinary registration passwords require at least six characters.
- New registrations require an email verification link. Existing accounts from earlier V2.x databases remain verified during the additive migration, so existing members are not locked out.
- One-time password-reset email links expire after one hour. Verification links expire after 24 hours. Token values are random and only SHA-256 hashes are stored in PostgreSQL.
- Login failures are rate-limited by IP and a keyed identity fingerprint; repeated failures trigger a temporary account-identity lock.
- Session IDs are regenerated after login. Session cookies are HTTP-only, SameSite=Lax and Secure in production.
- Signed-in members can change their password and revoke other active sessions from Dashboard → Account → Security controls.
- Public profile privacy is respected by the public profile page and Messenger chat-info panel. A private member's public ID/profile details are not disclosed there.
- Production registration and password recovery require SMTP configuration. If SMTP is not configured in development, verification links are printed to the local server console for testing.

### Messenger 2.0
- Private one-to-one chats and member-created group conversations.
- Live Socket.IO message delivery, typing indicator, online presence, per-message seen receipts, emoji reactions and quoted replies.
- Message history is loaded only for a conversation member; socket join/send/read/reaction actions verify membership server-side.
- Profile avatars are shown at defined sizes across conversation list, chat header, message, search results and info panel. Profile image upload includes square crop, zoom and positioning controls; images are compressed in the browser before upload.
- Chat info panel shows public profile ID and public details only when the member's profile is public.
- Message activity creates in-app notifications for conversation members.

### Skill community / gamification
- Seven-day skill test with skill-specific tasks. Each task must be submitted and reviewed; approval progresses the member through non-privileged skill ranks and can award the Skill Graduate achievement.
- Owner/admin review can approve a task or request a revision with feedback.
- Owner-created community challenges, member project submissions, moderation review and achievement awards.
- Public leaderboard ranks public members by approved project count and earned achievements.
- Community ranks/achievements do **not** grant admin permissions.

### Platform Owner control center
- Owner-only member activation/deactivation, role management and community-rank assignment.
- Admin analytics: members, visitors, conversations, messages, active skill events, pending reviews and challenges.
- Owner audit log records member status, role and rank changes.
- The configured Platform Owner is unique. The founder identity and the `PLATFORM OWNER` profile rank are established during bootstrap.
- A one-time database bootstrap flag prevents `ADMIN_PASSWORD` from resetting the password on every ordinary restart. After first successful initialization, remove `ADMIN_PASSWORD` from the deployment environment.

## Requirements
- Node.js 20 or later (below 27)
- PostgreSQL 13 or later recommended
- SMTP account for production registration verification and password reset

## Run locally (Windows 10/11)

1. Extract this ZIP.
2. Install Node.js if it is not already installed.
3. Install and start PostgreSQL, and create a database named `tanjil_identity` (or choose another name).
4. Copy `.env.example` to `.env` and fill in the database URL and a random session secret of at least 32 characters.
5. From the project folder, open PowerShell / Windows Terminal and run:

```powershell
npm install
npm start
```

6. Open `http://localhost:3000`.

Do not double-click `.js` files. They are Node.js source modules, not Windows Script Host programs. Open them in VS Code/Notepad or run the app with `npm start`.

## Render deployment / new GitHub repository

1. Create a new empty GitHub repository.
2. Extract this ZIP and upload the **contents** of `TANJIL-CYBER-IDENTITY-V2.5` into the repository root (do not add an extra nested project folder).
3. Create a Render PostgreSQL database and a Render Web Service connected to the new repository.
4. Use these commands:
   - Build command: `npm install`
   - Start command: `npm start`
5. Add the environment variables below in Render → Web Service → Environment.

### Required environment variables

| Key | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Render PostgreSQL Internal Database URL (or valid reachable PostgreSQL URL) |
| `SESSION_SECRET` | Random secret, at least 32 characters |
| `APP_URL` | Your actual public HTTPS site URL, e.g. `https://your-service.onrender.com` |
| `ADMIN_USERNAME` | Your chosen owner username (e.g. `tanjil.4x`) |
| `ADMIN_PASSWORD` | First-time owner password, at least 12 characters |
| `ADMIN_EMAIL` | Owner's complete, correct email; needed only if the owner account does not already exist |

### SMTP variables (required for production email)

| Key | Value |
|---|---|
| `SMTP_HOST` | SMTP provider host |
| `SMTP_PORT` | Usually `587` or `465` |
| `SMTP_SECURE` | `false` for STARTTLS on 587; `true` for implicit TLS on 465 |
| `SMTP_USER` | SMTP username |
| `SMTP_PASS` | SMTP password / provider app password |
| `MAIL_FROM` | Verified sender address, e.g. `TANJIL.EXE <no-reply@yourdomain.com>` |

Do not paste actual passwords, database URLs, SMTP credentials or session secrets into GitHub, chat messages or `.env.example`. Add the values directly in Render Environment. If using Gmail SMTP, use an app password with an account that has the required two-step verification; never use or share the normal Gmail account password.

### Owner bootstrap behaviour

- If `ADMIN_USERNAME` already exists, the first bootstrap promotes it to Platform Owner and initializes the password only if the database has not recorded the one-time bootstrap flag.
- If the account does not exist, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` so the server can create it.
- The first owner bootstrap requires an admin password of 12–72 characters. This is intentionally stricter than the six-character minimum for ordinary member accounts.
- Once the app starts successfully and the owner is initialized, remove `ADMIN_PASSWORD` from Render Environment. The database flag keeps later restarts from resetting a password that the owner changed from the dashboard.
- If you need to recover the owner account later, use the email password-reset flow; do not re-enable the bootstrap password unless intentionally performing a controlled first-time setup.

## Database and health check

On every server start, `index.js` executes `database/schema.sql`. The migration uses `CREATE TABLE IF NOT EXISTS` and `ADD COLUMN IF NOT EXISTS`; it does not intentionally drop existing tables or user rows. Existing V2.x member accounts are considered email-verified when the new `email_verified` column is first added to their existing table. New registrations are created unverified and must follow the emailed link.

After deployment, open:

`https://YOUR-SITE/api/health`

Expected high-level fields are `status: online`, `database: connected`, `schema: ready`, and an empty `missingTables` array. If it reports `incomplete`, copy the full JSON and the Render startup log; do not delete or recreate your database as a first step.

## Main routes

| Page | Purpose |
|---|---|
| `/` | Public landing page, skills and account login/register |
| `/guides.html` | Learning guides |
| `/messenger.html` | Private/group real-time Messenger |
| `/dashboard.html` | Member dashboard, QR and account security controls |
| `/profile.html` | Edit personal profile, skills and cropped avatar |
| `/skill-test.html` | Seven-day skill test and owner review queue |
| `/challenges.html` | Community project challenges and submissions |
| `/leaderboard.html` | Public community leaderboard |
| `/notifications.html` | Signed-in member activity/notification center |
| `/admin.html` | Admin / Platform Owner control center |
| `/account-security.html` | Email verification and password recovery |

## Important limitations / not yet production-certified

- SMTP deliverability depends on the provider's host, credentials, sender verification and sending limits; configure and test it with an account you control.
- There is no independent security audit, penetration test, load test, browser E2E suite or live Render/PostgreSQL verification in this source release.
- Messenger currently implements text messages, replies, reactions, typing, presence and seen receipts; it does not yet include end-to-end encryption, message attachments, voice/video calls, blocking/reporting or message deletion.
- The leaderboard is a transparent public-community metric, not a real-money reward or a guarantee of a professional qualification.
- Do not grant admin/owner privileges based on challenge completion. Platform roles are controlled separately by the Platform Owner.

## Version

`2.5.0` — TANJIL CYBER IDENTITY Professional Edition.
