'use strict';
const express = require('express');
const { pool } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, notification_type, title, body, href, is_read, created_at
       FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60`,
      [req.user.id]
    );
    const unread = result.rows.filter(row => !row.is_read).length;
    res.json({ success: true, notifications: result.rows, unreadCount: unread });
  } catch (error) { next(error); }
});

router.patch('/:id/read', async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid notification.' });
  try {
    const result = await pool.query(
      'UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, req.user.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ success: true });
  } catch (error) { next(error); }
});

router.post('/read-all', async (req, res, next) => {
  try {
    const result = await pool.query('UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE', [req.user.id]);
    res.json({ success: true, updated: result.rowCount });
  } catch (error) { next(error); }
});

module.exports = router;
