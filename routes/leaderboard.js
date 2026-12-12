'use strict';
const express = require('express');
const { pool } = require('../config/database');
const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, p.display_name, p.avatar_url, p.rank_title,
              COUNT(DISTINCT a.achievement_key)::int AS achievement_count,
              COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'approved')::int AS approved_challenges
       FROM users u JOIN profiles p ON p.user_id = u.id
       LEFT JOIN user_achievements a ON a.user_id = u.id
       LEFT JOIN challenge_submissions s ON s.user_id = u.id
       WHERE u.is_active = TRUE AND p.is_public = TRUE
       GROUP BY u.id, p.display_name, p.avatar_url, p.rank_title
       ORDER BY approved_challenges DESC, achievement_count DESC, u.created_at ASC
       LIMIT 50`
    );
    res.json({ success: true, leaderboard: result.rows.map((row, index) => ({ ...row, position: index + 1 })) });
  } catch (error) { next(error); }
});
module.exports = router;
