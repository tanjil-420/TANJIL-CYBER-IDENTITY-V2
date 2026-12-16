# TANJIL CYBER IDENTITY V2.6 — Community & Messenger Edition

A Node.js + Express + PostgreSQL platform for digital identity, skill learning, creator projects, community challenges and real-time messaging.

## Included modules

- Registration, email verification, login, password reset and secure PostgreSQL-backed sessions.
- Optional TOTP authenticator (RFC 6238) with encrypted-at-rest secret and one-time recovery codes.
- Account security event history and revoke-other-sessions action.
- Profile editor, avatar cropper, profile visibility, online-status privacy and message-request preferences.
- Real-time private/group Messenger with presence privacy, typing indicators, replies, read receipts, reactions, message edit/delete and small image/audio/PDF/text attachments.
- Seven-day skill test, project challenges, notifications, leaderboard and member achievements.
- Owner Control Center with owner/admin separation, member actions and administrative audit history.
- Illustrated World Hub landing page and responsive dark/light/theme styles.

## Requirements

- Node.js 20–26
- PostgreSQL 13+
- SMTP account for production email verification and password reset

## Deploy to Render (new repository)

1. Extract this ZIP. Upload the **contents** of `TANJIL-CYBER-IDENTITY-V2.6` to the root of a new GitHub repository.
2. Create a PostgreSQL database in Render. Keep it in the same region as the Web Service.
3. Create a Render Web Service connected to the new GitHub repository.
4. Build command: `npm install`
5. Start command: `npm start`
6. Add the environment variables below. Use Render's **Internal Database URL** for `DATABASE_URL` when the database and service share a region.
7. Deploy. The server runs idempotent `database/schema.sql` migrations before listening.
8. Open `/api/health`. It should return `status: online`, `schema: ready`, and an empty `missingTables` array.

### Required Environment Variables

```env
NODE_ENV=production
DATABASE_URL=postgresql://... (Render Internal Database URL)
SESSION_SECRET=<at least 32 random characters; keep private>
APP_URL=https://<your-service>.onrender.com
ADMIN_USERNAME=<your intended owner username>
ADMIN_PASSWORD=<unique 12–72 character one-time bootstrap password>
ADMIN_EMAIL=<your real email address>
```

The first successful startup creates/promotes the configured Owner and locks the bootstrap in `platform_settings`. Remove `ADMIN_PASSWORD` from Render after that first successful startup. On future restarts, the configured username must match the existing Platform Owner; the app refuses automatic Owner transfer and does not reset the Owner password.

### SMTP (required for production registration and password reset)

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<your full Gmail address>
SMTP_PASS=<Google App Password, not your regular Gmail password>
MAIL_FROM=TANJIL CYBER IDENTITY <your-address@gmail.com>
```

Use a Google App Password only after enabling 2-Step Verification on your Google account. Do not commit real credentials to GitHub.

## Local development

```bash
npm install
cp .env.example .env
# edit DATABASE_URL and SESSION_SECRET in .env
npm run dev
```

PowerShell users can copy `.env.example` to `.env` manually. `.env` is ignored by Git.

## Messenger attachment limits

The Messenger accepts JPEG, PNG, WebP, GIF, PDF, WebM/Ogg/MP3 audio, and plain text files up to 450 KB each. Files are stored in PostgreSQL as data URLs. For a larger production community, replace this with private object storage (S3-compatible) and signed download URLs.

## Security notes

- TOTP secrets are encrypted with AES-256-GCM using a key derived from `SESSION_SECRET`. If the session secret is rotated, users may need to disable/re-enrol TOTP through an owner-assisted recovery process.
- Recovery codes are stored as SHA-256 hashes and shown once.
- Message edit is limited to the sender within 15 minutes. Message delete is available to the sender, group admins/owners, or Platform Owner.
- Community ranks never grant privileged admin permissions.
- Presence is only broadcast to users who share a conversation with the member, and only when the member has enabled online-status visibility.
- No End-to-End Encryption or voice/video calling is implemented in this release. HTTPS and database protections do not make chat E2EE.
- Run `npm run check` for static project validation. This does not replace live database, email or browser tests.

## Validation

```bash
npm run check
```
