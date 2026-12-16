require("dotenv").config();

const fs = require("fs");
const http = require("http");
const path = require("path");
const express = require("express");
const helmet = require("helmet");
const session = require("express-session");
const pgSession = require("connect-pg-simple")(session);
const rateLimit = require("express-rate-limit");
const { Server } = require("socket.io");

const { pool } = require("./config/database");
const { attachChatSocket } = require("./sockets/chatSocket");

const authRoutes = require("./routes/auth");
const profileRoutes = require("./routes/profile");
const qrRoutes = require("./routes/qr");
const adminRoutes = require("./routes/admin");
const chatRoutes = require("./routes/chat");
const siteRoutes = require("./routes/site");
const dashboardRoutes = require("./routes/dashboard");
const skillTestRoutes = require("./routes/skill-test");
const challengeRoutes = require("./routes/challenges");
const notificationRoutes = require("./routes/notifications");
const leaderboardRoutes = require("./routes/leaderboard");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const APP_VERSION = "2.6.0";
const isProduction = process.env.NODE_ENV === "production";

if (!process.env.SESSION_SECRET?.trim() || process.env.SESSION_SECRET.trim().length < 32) {
    throw new Error("SESSION_SECRET is missing or too short. Configure a random secret of at least 32 characters.");
}
if (isProduction && !process.env.APP_URL?.startsWith('https://')) {
    throw new Error("APP_URL must be the public HTTPS website URL in production.");
}

if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is missing. Configure your PostgreSQL connection URL.");
}

if (isProduction) app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://cdn.socket.io"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "https:"],
            mediaSrc: ["'self'", "data:"],
            connectSrc: ["'self'", "ws:", "wss:"],
            objectSrc: ["'none'"],
            frameAncestors: ["'none'"]
        }
    }
}));

app.use(express.json({ limit: "750kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));
app.use((req, res, next) => {
    if (req.body === undefined) req.body = {};
    next();
});

const sessionStore = new pgSession({
    pool,
    tableName: "user_sessions",
    createTableIfMissing: true
});

const sessionMiddleware = session({
    store: sessionStore,
    name: "tanjil.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: isProduction,
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000
    }
});

app.use(sessionMiddleware);

app.use((req, res, next) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    const origin = req.get("origin");
    if (!origin) return next();
    try {
        const requestOrigin = new URL(`${req.protocol}://${req.get("host")}`).origin;
        if (new URL(origin).origin !== requestOrigin) {
            return res.status(403).json({ error: "Cross-origin request rejected." });
        }
    } catch {
        return res.status(403).json({ error: "Invalid request origin." });
    }
    next();
});

const io = new Server(server, {
    maxHttpBufferSize: 1e6,
    transports: ["websocket", "polling"]
});
io.engine.use(sessionMiddleware);
attachChatSocket(io);

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many attempts. Please try again later." }
});

app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);
app.use("/api/auth/verify-email", authLimiter);
app.use("/api/auth/resend-verification", authLimiter);
app.use("/api/auth/password-reset/request", authLimiter);
app.use("/api/auth/password-reset/complete", authLimiter);
app.use("/api/auth/2fa", authLimiter);
app.use("/api/auth", authRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/qr", qrRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/site", siteRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/skill-test", skillTestRoutes);
app.use("/api/challenges", challengeRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/leaderboard", leaderboardRoutes);

app.get("/api/health", async (req, res) => {
    try {
        await pool.query("SELECT 1");
        const result = await pool.query(`
            SELECT
                to_regclass('public.users') IS NOT NULL AS users,
                to_regclass('public.profiles') IS NOT NULL AS profiles,
                to_regclass('public.conversations') IS NOT NULL AS conversations,
                to_regclass('public.conversation_members') IS NOT NULL AS conversation_members,
                to_regclass('public.messages') IS NOT NULL AS messages,
                to_regclass('public.user_sessions') IS NOT NULL AS user_sessions,
                to_regclass('public.site_visitors') IS NOT NULL AS site_visitors,
                to_regclass('public.skill_test_enrollments') IS NOT NULL AS skill_test_enrollments,
                to_regclass('public.skill_test_tasks') IS NOT NULL AS skill_test_tasks,
                to_regclass('public.message_reactions') IS NOT NULL AS message_reactions,
                to_regclass('public.message_read_receipts') IS NOT NULL AS message_read_receipts,
                to_regclass('public.user_achievements') IS NOT NULL AS user_achievements,
                to_regclass('public.challenges') IS NOT NULL AS challenges,
                to_regclass('public.challenge_submissions') IS NOT NULL AS challenge_submissions,
                to_regclass('public.account_tokens') IS NOT NULL AS account_tokens,
                to_regclass('public.auth_login_attempts') IS NOT NULL AS auth_login_attempts,
                to_regclass('public.admin_audit_log') IS NOT NULL AS admin_audit_log,
                to_regclass('public.platform_settings') IS NOT NULL AS platform_settings,
                to_regclass('public.totp_recovery_codes') IS NOT NULL AS totp_recovery_codes,
                to_regclass('public.account_security_events') IS NOT NULL AS account_security_events,
                to_regclass('public.notifications') IS NOT NULL AS notifications,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='messages' AND column_name='attachment_data') AS message_attachments,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='messages' AND column_name='deleted_at') AS message_edit_delete,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='totp_enabled') AS two_factor_auth,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='is_platform_owner') AS platform_owner_column,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='rank_title') AS profile_rank_column,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='show_online_status') AS online_privacy,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='allow_messages_from') AS message_privacy,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='messages' AND column_name='reply_to_id') AS message_replies
        `);
        const tables = result.rows[0];
        const missingTables = Object.entries(tables).filter(([, exists]) => !exists).map(([name]) => name);
        const schemaReady = missingTables.length === 0;

        res.status(schemaReady ? 200 : 503).json({
            status: schemaReady ? "online" : "incomplete",
            project: "TANJIL CYBER IDENTITY",
            version: APP_VERSION,
            database: "connected",
            schema: schemaReady ? "ready" : "incomplete",
            tables,
            missingTables,
            messenger: "enabled",
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error("HEALTH CHECK FAILED:", error);
        res.status(503).json({ status: "offline", database: "disconnected" });
    }
});

app.use(express.static(path.join(__dirname, "public"), {
    index: "index.html",
    maxAge: isProduction ? "1h" : 0
}));

app.get(["/user/:username", "/u/:username"], (req, res) => {
    res.sendFile(path.join(__dirname, "public", "public-profile.html"));
});

app.use("/api", (req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
});

app.use((error, req, res, next) => {
    console.error("SERVER ERROR:", error);
    if (res.headersSent) return next(error);
    res.status(500).json({ error: "Internal server error." });
});

async function initializeDatabase() {
    const schemaPath = path.join(__dirname, "database", "schema.sql");
    const schemaSql = fs.readFileSync(schemaPath, "utf8");
    await pool.query(schemaSql);
    console.log("Database schema initialized and verified.");
}

async function bootstrapAdmin() {
    const username = String(process.env.ADMIN_USERNAME || "").trim().toLowerCase();
    const password = String(process.env.ADMIN_PASSWORD || "");
    if (!username) return;
    if (!/^[a-z0-9]+(?:[._][a-z0-9]+)*$/.test(username)) {
        throw new Error("ADMIN_USERNAME contains invalid characters.");
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(7262026)");
        const flagResult = await client.query(
            "SELECT setting_value FROM platform_settings WHERE setting_key = 'owner_bootstrap_complete' FOR UPDATE"
        );
        const alreadyBootstrapped = flagResult.rows[0]?.setting_value === 'true';
        const ownerResult = await client.query(
            "SELECT id, username FROM users WHERE is_platform_owner = TRUE FOR UPDATE"
        );
        const existing = await client.query(
            "SELECT id, username FROM users WHERE username = $1 FOR UPDATE", [username]
        );

        if (alreadyBootstrapped) {
            if (!ownerResult.rows.length || ownerResult.rows[0].username !== username || !existing.rows.length) {
                throw new Error("Owner bootstrap is locked. The configured username does not match the existing Platform Owner. Refusing to transfer privileges.");
            }
            // Deliberately do not reapply ADMIN_PASSWORD or transfer Owner on routine restarts.
            await client.query("COMMIT");
            console.log(`Platform Owner verified: @${username} (one-time bootstrap locked).`);
            return;
        }

        let ownerId;
        if (existing.rows.length) {
            ownerId = existing.rows[0].id;
            if (password) {
                if (password.length < 12 || password.length > 72) throw new Error("First-time ADMIN_PASSWORD must contain 12–72 characters.");
                const bcrypt = require("bcryptjs");
                const hash = await bcrypt.hash(password, 12);
                await client.query(
                    "UPDATE users SET password_hash=$1, role='admin', is_active=TRUE, email_verified=TRUE, email_verified_at=COALESCE(email_verified_at,NOW()), updated_at=NOW() WHERE id=$2",
                    [hash, ownerId]
                );
            } else {
                await client.query("UPDATE users SET role='admin', is_active=TRUE, email_verified=TRUE, email_verified_at=COALESCE(email_verified_at,NOW()), updated_at=NOW() WHERE id=$1", [ownerId]);
            }
        } else {
            const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
            if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Owner account not found. Set ADMIN_EMAIL for first-time setup.");
            if (password.length < 12 || password.length > 72) throw new Error("First-time ADMIN_PASSWORD must contain 12–72 characters.");
            const bcrypt = require("bcryptjs");
            const hash = await bcrypt.hash(password, 12);
            const created = await client.query(
                `INSERT INTO users (username,email,password_hash,role,email_verified,email_verified_at)
                 VALUES ($1,$2,$3,'admin',TRUE,NOW()) RETURNING id`, [username,email,hash]
            );
            ownerId = created.rows[0].id;
            await client.query("INSERT INTO profiles (user_id,display_name) VALUES ($1,$2) ON CONFLICT (user_id) DO NOTHING", [ownerId, username]);
        }

        if (ownerResult.rows.length && String(ownerResult.rows[0].id) !== String(ownerId)) {
            throw new Error("A different Platform Owner already exists. Refusing to transfer Owner privileges automatically.");
        }
        await client.query("UPDATE users SET role='admin', is_platform_owner=TRUE WHERE id=$1", [ownerId]);
        await client.query("UPDATE profiles SET rank_title='PLATFORM OWNER', updated_at=NOW() WHERE user_id=$1", [ownerId]);
        await client.query(
            `INSERT INTO platform_settings (setting_key,setting_value,updated_at)
             VALUES ('owner_bootstrap_complete','true',NOW())
             ON CONFLICT (setting_key) DO UPDATE SET setting_value='true', updated_at=NOW()`
        );
        await client.query("COMMIT");
        console.log(`One-time Platform Owner initialization completed for @${username}. Remove ADMIN_PASSWORD from the service environment now.`);
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}
async function startServer() {
    try {
        await pool.query("SELECT 1");
        await initializeDatabase();
        await bootstrapAdmin();

        server.listen(PORT, "0.0.0.0", () => {
            console.log("--------------------------------");
            console.log(" TANJIL CYBER IDENTITY V2.6");
            console.log("--------------------------------");
            console.log(`Server: http://localhost:${PORT}`);
            console.log("Database: Connected");
            console.log("Schema: Ready");
            console.log("Socket.IO: Active");
            console.log("--------------------------------");
        });
    } catch (error) {
        console.error("SERVER START FAILED:", error);
        process.exit(1);
    }
}

async function shutdown(signal) {
    console.log(`${signal} received. Shutting down server...`);
    io.close(async () => {
        try {
            await pool.end();
            process.exit(0);
        } catch (error) {
            console.error("SHUTDOWN ERROR:", error);
            process.exit(1);
        }
    });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

startServer();
