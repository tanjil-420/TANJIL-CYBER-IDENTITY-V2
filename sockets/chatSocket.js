
const { pool } = require("../config/database");
const { createNotification } = require("../utils/notifications");

const REACTION_EMOJIS = new Set(["👍", "❤️", "😂", "🎉", "🔥", "👏"]);
const onlineUsers = new Map();
const eventWindows = new Map();

function allowEvent(userId, event, limit, windowMs) {
    const key = `${userId}:${event}`;
    const now = Date.now();
    const events = (eventWindows.get(key) || []).filter(timestamp => now - timestamp < windowMs);
    if (events.length >= limit) {
        eventWindows.set(key, events);
        return false;
    }
    events.push(now);
    eventWindows.set(key, events);
    return true;
}


async function emitPresenceToContacts(io, userId, username, online) {
    try {
        const contacts = await pool.query(
            `SELECT DISTINCT cm.user_id
             FROM conversation_members mine
             JOIN conversation_members cm ON cm.conversation_id=mine.conversation_id
             JOIN profiles p ON p.user_id=$1
             WHERE mine.user_id=$1 AND cm.user_id<>$1 AND p.show_online_status=TRUE`, [userId]
        );
        for (const row of contacts.rows) {
            io.to(`user:${row.user_id}`).emit('presence:update', { userId, username, online });
        }
    } catch (error) { console.error('PRESENCE PRIVACY ROUTING FAILED:', error.message); }
}
function validateAttachment(input) {
    if (!input || typeof input !== 'object') return null;
    const allowed = new Set(['image/jpeg','image/png','image/webp','image/gif','application/pdf','audio/webm','audio/ogg','audio/mpeg','text/plain']);
    const mime = String(input.mime || '').toLowerCase();
    const data = String(input.dataUrl || '');
    if (!allowed.has(mime)) throw new Error('This attachment type is not supported.');
    const prefix = `data:${mime};base64,`;
    if (!data.startsWith(prefix) || data.length > 620000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.slice(prefix.length))) throw new Error('Attachment is invalid or too large (maximum 450 KB).');
    const raw = Buffer.from(data.slice(prefix.length), 'base64');
    if (!raw.length || raw.length > 450000) throw new Error('Attachment is larger than 450 KB.');
    const starts = (...bytes) => bytes.every((value,index) => raw[index] === value);
    if (mime === 'image/jpeg' && !starts(0xff,0xd8,0xff)) throw new Error('JPEG file signature is invalid.');
    if (mime === 'image/png' && !starts(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)) throw new Error('PNG file signature is invalid.');
    if (mime === 'image/gif' && !(['GIF87a','GIF89a'].includes(raw.subarray(0,6).toString('ascii')))) throw new Error('GIF file signature is invalid.');
    if (mime === 'image/webp' && !(raw.subarray(0,4).toString('ascii') === 'RIFF' && raw.subarray(8,12).toString('ascii') === 'WEBP')) throw new Error('WebP file signature is invalid.');
    if (mime === 'application/pdf' && raw.subarray(0,5).toString('ascii') !== '%PDF-') throw new Error('PDF file signature is invalid.');
    if (mime === 'audio/ogg' && raw.subarray(0,4).toString('ascii') !== 'OggS') throw new Error('Ogg file signature is invalid.');
    if (mime === 'audio/webm' && !starts(0x1a,0x45,0xdf,0xa3)) throw new Error('WebM file signature is invalid.');
    if (mime === 'audio/mpeg' && !(raw.subarray(0,3).toString('ascii') === 'ID3' || (raw[0] === 0xff && (raw[1] & 0xe0) === 0xe0))) throw new Error('MP3 file signature is invalid.');
    const name = String(input.name || 'attachment').replace(/[\\/\\:*?"<>|\x00-\x1F]/g,'_').slice(0,180) || 'attachment';
    return { dataUrl: data, mime, name, size: raw.length };
}

function attachChatSocket(io) {

    io.use(async (socket, next) => {
        try {
            const session = socket.request.session;

            if (!session || !session.userId) {
                return next(new Error("Authentication required."));
            }

            const result = await pool.query(
                `SELECT id, username, is_active, role, is_platform_owner
                 FROM users
                 WHERE id = $1`,
                [session.userId]
            );

            if (!result.rows.length || !result.rows[0].is_active) {
                return next(new Error("Account unavailable."));
            }

            socket.user = result.rows[0];

            next();

        } catch (error) {
            next(new Error("Authentication failed."));
        }
    });

    io.on("connection", socket => {

        const userId = socket.user.id;
        const key = String(userId);
        const typingLastSent = new Map();
        const presence = onlineUsers.get(key) || { userId, username: socket.user.username, sockets: 0 };
        presence.sockets++;
        onlineUsers.set(key, presence);

        socket.join(`user:${userId}`);
        (async () => {
            const visibleContacts = await pool.query(
                `SELECT DISTINCT cm.user_id FROM conversation_members mine
                 JOIN conversation_members cm ON cm.conversation_id=mine.conversation_id
                 JOIN profiles p ON p.user_id=cm.user_id
                 WHERE mine.user_id=$1 AND cm.user_id<>$1 AND p.show_online_status=TRUE`, [userId]
            );
            const visibleIds = new Set(visibleContacts.rows.map(row => String(row.user_id)));
            socket.emit("presence:snapshot", [...onlineUsers.values()].filter(item => visibleIds.has(String(item.userId))).map(({ userId: id, username }) => ({ userId: id, username })));
        })().catch(error => console.error('PRESENCE SNAPSHOT FAILED:', error.message));
        if (presence.sockets === 1) {
            emitPresenceToContacts(io, userId, socket.user.username, true).catch(() => {});
        }

        console.log(
            `Messenger connected: ${socket.user.username}`
        );

        // LOAD USER CONVERSATIONS
        socket.on("chat:sync", async callback => {
            try {
                const result = await pool.query(
                    `SELECT c.id, c.type, c.name
                     FROM conversations c
                     JOIN conversation_members cm
                     ON cm.conversation_id = c.id
                     WHERE cm.user_id = $1`,
                    [userId]
                );

                for (const conversation of result.rows) {
                    socket.join(`conversation:${conversation.id}`);
                }

                if (typeof callback === "function") {
                    callback({
                        success: true,
                        conversations: result.rows
                    });
                }

            } catch (error) {
                if (typeof callback === "function") {
                    callback({
                        success: false,
                        error: "Unable to load conversations."
                    });
                }
            }
        });

        // JOIN A CONVERSATION
        socket.on("chat:join", async (data, callback) => {
            try {
                const conversationId = Number(data?.conversationId);

                if (!Number.isSafeInteger(conversationId) ||
                    conversationId <= 0) {
                    throw new Error("Invalid conversation.");
                }

                const result = await pool.query(
                    `SELECT 1
                     FROM conversation_members
                     WHERE conversation_id = $1
                     AND user_id = $2`,
                    [conversationId, userId]
                );

                if (!result.rows.length) {
                    throw new Error("Access denied.");
                }

                socket.join(`conversation:${conversationId}`);

                if (typeof callback === "function") {
                    callback({ success: true });
                }

            } catch (error) {
                if (typeof callback === "function") {
                    callback({
                        success: false,
                        error: error.message
                    });
                }
            }
        });

        // SEND MESSAGE
        socket.on("chat:send", async (data, callback) => {
            try {
                const conversationId = Number(data?.conversationId);
                const content = typeof data?.content === "string" ? data.content.trim() : "";
                const attachment = validateAttachment(data?.attachment);
                const replyToId = data?.replyToId == null ? null : Number(data.replyToId);

                if (!Number.isSafeInteger(conversationId) ||
                    conversationId <= 0) {
                    throw new Error("Invalid conversation.");
                }

                if ((!content && !attachment) || content.length > 4000) throw new Error("Message must contain text or one supported attachment (text up to 4000 characters).");
                if (replyToId !== null && (!Number.isSafeInteger(replyToId) || replyToId <= 0)) throw new Error("Invalid reply target.");
                if (!allowEvent(userId, "message", 30, 60_000)) throw new Error("Message rate limit reached. Please wait before sending more.");

                const membership = await pool.query(
                    `SELECT 1
                     FROM conversation_members
                     WHERE conversation_id = $1
                     AND user_id = $2`,
                    [conversationId, userId]
                );

                if (!membership.rows.length) {
                    throw new Error("You are not a conversation member.");
                }

                if (replyToId !== null) {
                    const parent = await pool.query("SELECT id FROM messages WHERE id = $1 AND conversation_id = $2", [replyToId, conversationId]);
                    if (!parent.rows.length) throw new Error("The message you are replying to is unavailable.");
                }

                const inserted = await pool.query(
                    `INSERT INTO messages (conversation_id, sender_id, content, reply_to_id, attachment_data, attachment_name, attachment_mime, attachment_size)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                     RETURNING id`,
                    [conversationId, userId, content, replyToId, attachment?.dataUrl || null, attachment?.name || null, attachment?.mime || null, attachment?.size || null]
                );
                const messageResult = await pool.query(
                    `SELECT m.id, m.conversation_id, m.sender_id, m.reply_to_id, m.content, m.message_type, m.created_at, m.edited_at, m.deleted_at,
                            m.attachment_data, m.attachment_name, m.attachment_mime, m.attachment_size,
                            u.username AS sender_username, u.role AS sender_role, u.is_platform_owner AS sender_is_founder, p.avatar_url AS sender_avatar_url,
                            r.content AS reply_content, ru.username AS reply_sender_username,
                            '[]'::json AS reactions, ARRAY[]::text[] AS read_by
                     FROM messages m LEFT JOIN users u ON u.id = m.sender_id
                     LEFT JOIN profiles p ON p.user_id = u.id
                     LEFT JOIN messages r ON r.id = m.reply_to_id
                     LEFT JOIN users ru ON ru.id = r.sender_id
                     WHERE m.id = $1`, [inserted.rows[0].id]
                );
                const message = messageResult.rows[0];

                io.to(`conversation:${conversationId}`).emit(
                    "chat:new",
                    message
                );

                const recipientRows = await pool.query(
                    "SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2",
                    [conversationId, userId]
                );
                const previewText = content || (attachment ? `Shared ${attachment.mime.startsWith('image/') ? 'an image' : attachment.mime.startsWith('audio/') ? 'an audio clip' : 'a file'}` : '');
                const preview = previewText.length > 110 ? `${previewText.slice(0, 107)}…` : previewText;
                await Promise.all(recipientRows.rows.map(row => createNotification({
                    userId: row.user_id,
                    type: "message",
                    title: `New message from @${socket.user.username}`,
                    body: preview,
                    href: `/messenger.html?conversation=${conversationId}`,
                    io
                }).catch(error => console.error("MESSAGE NOTIFICATION FAILED:", error.message))));

                if (typeof callback === "function") {
                    callback({
                        success: true,
                        message
                    });
                }

            } catch (error) {
                if (typeof callback === "function") {
                    callback({
                        success: false,
                        error: error.message
                    });
                }
            }
        });

        // READ MESSAGES
        socket.on("chat:read", async (data, callback) => {
            try {
                const conversationId = Number(data?.conversationId);

                if (!Number.isSafeInteger(conversationId) ||
                    conversationId <= 0) {
                    throw new Error("Invalid conversation.");
                }

                const result = await pool.query(
                    `UPDATE conversation_members
                     SET last_read_at = NOW()
                     WHERE conversation_id = $1
                     AND user_id = $2
                     RETURNING conversation_id`,
                    [conversationId, userId]
                );

                if (!result.rows.length) {
                    throw new Error("Access denied.");
                }

                await pool.query(
                    `INSERT INTO message_read_receipts (message_id, user_id)
                     SELECT id, $2 FROM messages
                     WHERE conversation_id = $1 AND sender_id IS DISTINCT FROM $2
                     ORDER BY id DESC LIMIT 50
                     ON CONFLICT DO NOTHING`,
                    [conversationId, userId]
                );
                const receipts = await pool.query(
                    `SELECT message_id
                     FROM message_read_receipts
                     WHERE user_id = $1
                       AND message_id IN (
                           SELECT id FROM messages
                           WHERE conversation_id = $2 AND sender_id IS DISTINCT FROM $1
                           ORDER BY id DESC LIMIT 50
                       )`,
                    [userId, conversationId]
                );
                const messageIds = receipts.rows.map(row => row.message_id);

                io.to(`conversation:${conversationId}`).emit(
                    "chat:read:update",
                    {
                        conversationId,
                        userId,
                        username: socket.user.username,
                        messageIds,
                        lastReadAt: new Date().toISOString()
                    }
                );

                if (typeof callback === "function") {
                    callback({ success: true });
                }

            } catch (error) {
                if (typeof callback === "function") {
                    callback({
                        success: false,
                        error: error.message
                    });
                }
            }
        });

        socket.on("chat:typing", async (data, callback) => {
            try {
                const conversationId = Number(data?.conversationId);
                const isTyping = data?.typing === true;
                if (!Number.isSafeInteger(conversationId) || conversationId <= 0) {
                    throw new Error("Invalid conversation.");
                }
                const now = Date.now();
                if (now - (typingLastSent.get(conversationId) || 0) < 400) return;
                typingLastSent.set(conversationId, now);
                const membership = await pool.query(
                    "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
                    [conversationId, userId]
                );
                if (!membership.rows.length) throw new Error("Access denied.");
                socket.to(`conversation:${conversationId}`).emit("chat:typing", {
                    conversationId,
                    userId,
                    username: socket.user.username,
                    typing: isTyping
                });
                if (typeof callback === "function") callback({ success: true });
            } catch (error) {
                if (typeof callback === "function") callback({ success: false, error: error.message });
            }
        });

        socket.on("chat:reaction", async (data, callback) => {
            try {
                const conversationId = Number(data?.conversationId);
                const messageId = Number(data?.messageId);
                const emoji = data?.emoji;
                if (!Number.isSafeInteger(conversationId) || conversationId <= 0 ||
                    !Number.isSafeInteger(messageId) || messageId <= 0 ||
                    !REACTION_EMOJIS.has(emoji)) {
                    throw new Error("Invalid reaction.");
                }
                if (!allowEvent(userId, "reaction", 60, 60_000)) throw new Error("Reaction rate limit reached. Please wait before reacting again.");
                const member = await pool.query(
                    `SELECT 1 FROM conversation_members
                     WHERE conversation_id = $1 AND user_id = $2`,
                    [conversationId, userId]
                );
                if (!member.rows.length) throw new Error("Access denied.");
                const target = await pool.query(
                    "SELECT 1 FROM messages WHERE id = $1 AND conversation_id = $2",
                    [messageId, conversationId]
                );
                if (!target.rows.length) throw new Error("Message not found.");
                const existing = await pool.query(
                    "SELECT emoji FROM message_reactions WHERE message_id = $1 AND user_id = $2",
                    [messageId, userId]
                );
                if (existing.rows[0]?.emoji === emoji) {
                    await pool.query("DELETE FROM message_reactions WHERE message_id = $1 AND user_id = $2", [messageId, userId]);
                } else {
                    await pool.query(
                        `INSERT INTO message_reactions (message_id, user_id, emoji)
                         VALUES ($1, $2, $3)
                         ON CONFLICT (message_id, user_id)
                         DO UPDATE SET emoji = EXCLUDED.emoji, created_at = NOW()`,
                        [messageId, userId, emoji]
                    );
                }
                const result = await pool.query(
                    `SELECT emoji, COUNT(*)::int AS count, BOOL_OR(user_id = $2) AS reacted
                     FROM message_reactions WHERE message_id = $1 GROUP BY emoji ORDER BY emoji`,
                    [messageId, userId]
                );
                const update = { conversationId, messageId, reactions: result.rows };
                io.to(`conversation:${conversationId}`).emit("chat:reaction:update", update);
                if (typeof callback === "function") callback({ success: true, ...update });
            } catch (error) {
                if (typeof callback === "function") callback({ success: false, error: error.message });
            }
        });


        socket.on('chat:edit', async (data, callback) => {
            try {
                const conversationId = Number(data?.conversationId);
                const messageId = Number(data?.messageId);
                const content = String(data?.content || '').trim();
                if (!Number.isSafeInteger(conversationId) || !Number.isSafeInteger(messageId) || !content || content.length > 4000) throw new Error('Invalid message edit.');
                if (!allowEvent(userId, 'edit', 20, 60000)) throw new Error('Edit rate limit reached.');
                const result = await pool.query(
                    `UPDATE messages m SET content=$1, edited_at=NOW()
                     WHERE m.id=$2 AND m.conversation_id=$3 AND m.sender_id=$4
                       AND m.deleted_at IS NULL AND m.created_at > NOW()-INTERVAL '15 minutes'
                       AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=$3 AND cm.user_id=$4)
                     RETURNING m.id,m.conversation_id,m.content,m.edited_at`,
                    [content,messageId,conversationId,userId]
                );
                if (!result.rows.length) throw new Error('Message cannot be edited (only your own messages within 15 minutes).');
                io.to(`conversation:${conversationId}`).emit('chat:message:edited', { ...result.rows[0] });
                if (typeof callback === 'function') callback({ success:true, message:result.rows[0] });
            } catch (error) { if (typeof callback === 'function') callback({ success:false,error:error.message }); }
        });

        socket.on('chat:delete', async (data, callback) => {
            try {
                const conversationId = Number(data?.conversationId);
                const messageId = Number(data?.messageId);
                if (!Number.isSafeInteger(conversationId) || !Number.isSafeInteger(messageId)) throw new Error('Invalid message.');
                const permission = await pool.query(
                    `SELECT m.sender_id,cm.member_role,c.type,u.is_platform_owner
                     FROM messages m JOIN conversations c ON c.id=m.conversation_id
                     JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=$3
                     LEFT JOIN users u ON u.id=$3
                     WHERE m.id=$1 AND m.conversation_id=$2`, [messageId,conversationId,userId]
                );
                if (!permission.rows.length) throw new Error('Message not found or access denied.');
                const row = permission.rows[0];
                const allowed = String(row.sender_id) === String(userId) || row.is_platform_owner === true || (row.type === 'group' && ['owner','admin'].includes(row.member_role));
                if (!allowed) throw new Error('Only the sender, group admins, or Platform Owner can delete this message.');
                const result = await pool.query(
                    `UPDATE messages SET content='This message was deleted.', attachment_data=NULL, attachment_name=NULL, attachment_mime=NULL, attachment_size=NULL, deleted_at=NOW()
                     WHERE id=$1 AND conversation_id=$2 AND deleted_at IS NULL RETURNING id,conversation_id,deleted_at`,
                    [messageId,conversationId]
                );
                if (!result.rows.length) throw new Error('Message is already deleted.');
                await pool.query('DELETE FROM message_reactions WHERE message_id=$1', [messageId]);
                io.to(`conversation:${conversationId}`).emit('chat:message:deleted', result.rows[0]);
                if (typeof callback === 'function') callback({ success:true });
            } catch (error) { if (typeof callback === 'function') callback({ success:false,error:error.message }); }
        });

        socket.on("disconnect", () => {
            const current = onlineUsers.get(key);
            if (current) {
                current.sockets--;
                if (current.sockets <= 0) {
                    onlineUsers.delete(key);
                    eventWindows.delete(`${userId}:message`);
                    eventWindows.delete(`${userId}:reaction`);
                    emitPresenceToContacts(io, userId, socket.user.username, false).catch(() => {});
                }
            }
            console.log(
                `Messenger disconnected: ${socket.user.username}`
            );
        });
    });
}

module.exports = { attachChatSocket };
