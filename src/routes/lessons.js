const express = require('express');
const db = require('../db');
const { HttpError, wrap } = require('../utils/http');
const { authenticate, requireRole } = require('../middleware/auth');
const rules = require('../rules/scheduleRules');

const router = express.Router();
router.use(authenticate);

const MAX_RANGE_DAYS = 31;
const nowTimeWIB = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(11, 16);

// Validasi rentang tanggal; "from" otomatis dimajukan ke hari ini bila sudah lewat.
function parseRange(query) {
  const today = rules.todayWIB();
  let { from, to } = query;
  if (!rules.isValidDate(from) || !rules.isValidDate(to)) throw new HttpError(400, 'Tanggal harus berformat YYYY-MM-DD');
  if (from < today) from = today;
  if (to < from) throw new HttpError(400, 'Tanggal akhir tidak boleh sebelum tanggal awal');
  if (rules.daysBetween(from, to) > MAX_RANGE_DAYS) throw new HttpError(400, `Rentang maksimal ${MAX_RANGE_DAYS} hari`);
  return { from, to };
}

// Daftar slot yang masih kosong untuk mapel + jenjang pada rentang tanggal.
async function findSlots({ subjectId, level, from, to, studentId }) {
  const base = await db.query(
    `SELECT a.id AS availability_id, a.day_of_week, to_char(a.start_time, 'HH24:MI') AS start_time,
            to_char(a.end_time, 'HH24:MI') AS end_time, u.id AS teacher_id, u.name AS teacher_name
     FROM teacher_subjects ts
     JOIN users u ON u.id = ts.teacher_id
     JOIN availability a ON a.teacher_id = u.id
     WHERE ts.subject_id = $1 AND ts.level = $2
     ORDER BY a.day_of_week, a.start_time, u.name`, [subjectId, level]);
  const booked = await db.query(
    `SELECT availability_id, to_char(lesson_date, 'YYYY-MM-DD') AS d FROM lessons
     WHERE status = 'scheduled' AND lesson_date BETWEEN $1 AND $2`, [from, to]);
  const mine = await db.query(
    `SELECT to_char(l.lesson_date, 'YYYY-MM-DD') AS d, to_char(a.start_time, 'HH24:MI') AS s
     FROM lessons l JOIN availability a ON a.id = l.availability_id
     WHERE l.student_id = $1 AND l.status = 'scheduled' AND l.lesson_date BETWEEN $2 AND $3`,
    [studentId, from, to]);
  const taken = new Set(booked.rows.map((b) => `${b.availability_id}|${b.d}`));
  const busy = new Set(mine.rows.map((m) => `${m.d}|${m.s}`));
  const today = rules.todayWIB(); const now = nowTimeWIB();
  const out = [];
  for (let d = from; d <= to; d = rules.addDays(d, 1)) {
    const wd = rules.weekdayOf(d);
    for (const s of base.rows) {
      if (s.day_of_week !== wd) continue;
      if (d === today && s.start_time <= now) continue;
      if (taken.has(`${s.availability_id}|${d}`) || busy.has(`${d}|${s.start_time}`)) continue;
      out.push({ ...s, lesson_date: d });
    }
  }
  return out;
}

router.get('/slots', requireRole('student'), wrap(async (req, res) => {
  const subjectId = Number(req.query.subject_id);
  if (!Number.isInteger(subjectId)) throw new HttpError(400, 'Pilih mata pelajaran');
  if (!rules.LEVELS.includes(req.query.level)) throw new HttpError(400, 'Pilih jenjang SD, SMP, atau SMA');
  const { from, to } = parseRange(req.query);
  res.json(await findSlots({ subjectId, level: req.query.level, from, to, studentId: req.user.id }));
}));

router.post('/', requireRole('student'), wrap(async (req, res) => {
  const availabilityId = Number(req.body.availability_id);
  const subjectId = Number(req.body.subject_id);
  const { level, lesson_date: date } = req.body;
  if (!Number.isInteger(availabilityId) || !Number.isInteger(subjectId)) throw new HttpError(400, 'Data pendaftaran tidak lengkap');
  if (!rules.LEVELS.includes(level)) throw new HttpError(400, 'Jenjang tidak valid');
  if (!rules.isValidDate(date)) throw new HttpError(400, 'Tanggal tidak valid');

  const slot = (await db.query(
    `SELECT id, teacher_id, day_of_week, to_char(start_time, 'HH24:MI') AS start_time
     FROM availability WHERE id = $1`, [availabilityId])).rows[0];
  if (!slot) throw new HttpError(404, 'Slot tidak ditemukan');
  if (rules.weekdayOf(date) !== slot.day_of_week) throw new HttpError(400, 'Tanggal tidak sesuai hari slot guru');
  const today = rules.todayWIB();
  if (date < today || (date === today && slot.start_time <= nowTimeWIB())) {
    throw new HttpError(400, 'Slot ini sudah lewat');
  }
  const teaches = await db.query(
    'SELECT 1 FROM teacher_subjects WHERE teacher_id = $1 AND subject_id = $2 AND level = $3',
    [slot.teacher_id, subjectId, level]);
  if (!teaches.rowCount) throw new HttpError(400, 'Guru tidak mengajar mata pelajaran dan jenjang tersebut');
  const clash = await db.query(
    `SELECT 1 FROM lessons l JOIN availability a ON a.id = l.availability_id
     WHERE l.student_id = $1 AND l.status = 'scheduled' AND l.lesson_date = $2 AND a.start_time = $3::time`,
    [req.user.id, date, slot.start_time]);
  if (clash.rowCount) throw new HttpError(409, 'Anda sudah punya les pada jam yang sama');

  try {
    const { rows } = await db.query(
      `INSERT INTO lessons (student_id, teacher_id, availability_id, subject_id, level, lesson_date)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [req.user.id, slot.teacher_id, slot.id, subjectId, level, date]);
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'Slot ini baru saja diambil siswa lain. Pilih slot lain');
    throw err;
  }
}));

// Les milik saya (siswa: yang didaftarkan; guru: yang diajarkan)
router.get('/mine', requireRole('student', 'teacher'), wrap(async (req, res) => {
  const col = req.user.role === 'student' ? 'l.student_id' : 'l.teacher_id';
  const { rows } = await db.query(
    `SELECT l.id, to_char(l.lesson_date, 'YYYY-MM-DD') AS lesson_date,
            to_char(a.start_time, 'HH24:MI') AS start_time, to_char(a.end_time, 'HH24:MI') AS end_time,
            l.status, l.level, s.name AS subject, t.name AS teacher_name, st.name AS student_name
     FROM lessons l
     JOIN availability a ON a.id = l.availability_id
     JOIN subjects s ON s.id = l.subject_id
     JOIN users t ON t.id = l.teacher_id
     JOIN users st ON st.id = l.student_id
     WHERE ${col} = $1 ORDER BY l.lesson_date DESC, a.start_time`, [req.user.id]);
  res.json(rows);
}));

module.exports = { path: '/api/lessons', router, findSlots, parseRange };
