'use strict';
const { pool } = require('../config/database');

async function createNotification({ userId, type = 'system', title, body = '', href = '/', io = null }) {
  if (!userId || !title) return null;
  const result = await pool.query(
    `INSERT INTO notifications (user_id, notification_type, title, body, href)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, notification_type, title, body, href, is_read, created_at`,
    [userId, String(type).slice(0, 40), String(title).slice(0, 120), String(body).slice(0, 500), href]
  );
  const notification = result.rows[0];
  if (io) io.to(`user:${userId}`).emit('notification:new', notification);
  return notification;
}

module.exports = { createNotification };
