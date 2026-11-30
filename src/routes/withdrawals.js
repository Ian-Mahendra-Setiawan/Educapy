const express = require('express');
const db = require('../db');
const { HttpError, wrap } = require('../utils/http');
const { authenticate, requireRole } = require('../middleware/auth');
const { todayWIB } = require('../rules/scheduleRules');

const router = express.Router();
router.use(authenticate);

// Mengubah status les milik pengguna yang masih terjadwal dan belum lewat.
async function changeStatus(lessonId, ownerColumn, userId, newStatus) {
  const { rows } = await db.query(
    `UPDATE lessons SET status = $1, updated_at = now()
     WHERE id = $2 AND ${ownerColumn} = $3 AND status = 'scheduled' AND lesson_date >= $4
     RETURNING id`, [newStatus, lessonId, userId, todayWIB()]);
  if (rows[0]) return;
  const exists = await db.query(`SELECT 1 FROM lessons WHERE id = $1 AND ${ownerColumn} = $2`, [lessonId, userId]);
  if (!exists.rowCount) throw new HttpError(404, 'Les tidak ditemukan');
  throw new HttpError(409, 'Les ini sudah dibatalkan atau sudah lewat');
}

// Siswa membatalkan pendaftaran les
router.post('/lessons/:id(\\d+)/cancel', requireRole('student'), wrap(async (req, res) => {
  await changeStatus(req.params.id, 'student_id', req.user.id, 'cancelled');
  res.json({ status: 'cancelled' });
}));

// Guru mengundurkan diri dari les. Admin akan menugaskan ulang lewat Ubah jadwal.
router.post('/lessons/:id(\\d+)/withdraw', requireRole('teacher'), wrap(async (req, res) => {
  await changeStatus(req.params.id, 'teacher_id', req.user.id, 'teacher_withdrawn');
  res.json({ status: 'teacher_withdrawn' });
}));

module.exports = { path: '/api/withdrawals', router };
