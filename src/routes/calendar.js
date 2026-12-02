const express = require('express');
const db = require('../db');
const { HttpError, wrap } = require('../utils/http');
const { authenticate, requireRole } = require('../middleware/auth');
const { isValidDate, daysBetween } = require('../rules/scheduleRules');

const router = express.Router();
router.use(authenticate);

const MAX_DAYS = 93;
function range(query) {
  const { from, to } = query;
  if (!isValidDate(from) || !isValidDate(to)) throw new HttpError(400, 'Tanggal harus berformat YYYY-MM-DD');
  if (to < from) throw new HttpError(400, 'Tanggal akhir tidak boleh sebelum tanggal awal');
  if (daysBetween(from, to) > MAX_DAYS) throw new HttpError(400, `Rentang maksimal ${MAX_DAYS} hari`);
  return { from, to };
}

// Kalender: siswa dan guru melihat jadwal sendiri, admin melihat seluruhnya
// (opsional difilter teacher_id / student_id).
router.get('/', wrap(async (req, res) => {
  const { from, to } = range(req.query);
  const params = [from, to];
  let filter = '';
  if (req.user.role === 'student') { params.push(req.user.id); filter = ` AND l.student_id = $${params.length}`; }
  else if (req.user.role === 'teacher') { params.push(req.user.id); filter = ` AND l.teacher_id = $${params.length}`; }
  else {
    for (const key of ['teacher_id', 'student_id']) {
      if (req.query[key]) {
        const v = Number(req.query[key]);
        if (!Number.isInteger(v)) throw new HttpError(400, `${key} tidak valid`);
        params.push(v); filter += ` AND l.${key} = $${params.length}`;
      }
    }
  }
  const { rows } = await db.query(
    `SELECT l.id, to_char(l.lesson_date, 'YYYY-MM-DD') AS lesson_date,
            to_char(a.start_time, 'HH24:MI') AS start_time, to_char(a.end_time, 'HH24:MI') AS end_time,
            l.status, l.level, s.name AS subject,
            t.id AS teacher_id, t.name AS teacher_name, st.id AS student_id, st.name AS student_name
     FROM lessons l
     JOIN availability a ON a.id = l.availability_id
     JOIN subjects s ON s.id = l.subject_id
     JOIN users t ON t.id = l.teacher_id
     JOIN users st ON st.id = l.student_id
     WHERE l.lesson_date BETWEEN $1 AND $2${filter}
     ORDER BY l.lesson_date, a.start_time`, params);
  res.json(rows);
}));

// Rekap jadwal mengajar per guru untuk evaluasi operasional (admin)
router.get('/rekap', requireRole('admin'), wrap(async (req, res) => {
  const { from, to } = range(req.query);
  const { rows } = await db.query(
    `SELECT t.id AS teacher_id, t.name AS teacher_name,
            count(l.id) FILTER (WHERE l.status = 'scheduled')::int AS scheduled,
            count(l.id) FILTER (WHERE l.status = 'teacher_withdrawn')::int AS withdrawn,
            count(l.id) FILTER (WHERE l.status = 'cancelled')::int AS cancelled
     FROM users t
     LEFT JOIN lessons l ON l.teacher_id = t.id AND l.lesson_date BETWEEN $1 AND $2
     WHERE t.role = 'teacher' GROUP BY t.id ORDER BY t.name`, [from, to]);
  res.json(rows);
}));

module.exports = { path: '/api/calendar', router };
