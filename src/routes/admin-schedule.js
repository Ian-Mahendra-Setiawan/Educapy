const express = require('express');
const db = require('../db');
const { HttpError, wrap } = require('../utils/http');
const { authenticate, requireRole } = require('../middleware/auth');
const rules = require('../rules/scheduleRules');
const { findSlots, parseRange } = require('./lessons');

const router = express.Router();
router.use(authenticate, requireRole('admin'));

async function getLesson(id) {
  const lesson = (await db.query(
    'SELECT id, student_id, subject_id, level, status FROM lessons WHERE id = $1', [id])).rows[0];
  if (!lesson) throw new HttpError(404, 'Les tidak ditemukan');
  return lesson;
}

// Slot kosong yang cocok (mapel + jenjang) untuk memindahkan atau mengganti guru pada les ini
router.get('/lessons/:id(\\d+)/slots', wrap(async (req, res) => {
  const lesson = await getLesson(req.params.id);
  const { from, to } = parseRange(req.query);
  res.json(await findSlots({
    subjectId: lesson.subject_id, level: lesson.level, from, to, studentId: lesson.student_id,
  }));
}));

// Mengubah jadwal: { availability_id, lesson_date }. Guru mengikuti pemilik slot baru.
router.put('/lessons/:id(\\d+)', wrap(async (req, res) => {
  const lesson = await getLesson(req.params.id);
  if (lesson.status === 'cancelled') throw new HttpError(409, 'Les yang dibatalkan siswa tidak dapat dijadwalkan ulang');
  const availabilityId = Number(req.body.availability_id);
  const date = req.body.lesson_date;
  if (!Number.isInteger(availabilityId)) throw new HttpError(400, 'Slot wajib dipilih');
  if (!rules.isValidDate(date)) throw new HttpError(400, 'Tanggal tidak valid');
  if (date < rules.todayWIB()) throw new HttpError(400, 'Tanggal tidak boleh sebelum hari ini');

  const slot = (await db.query(
    `SELECT id, teacher_id, day_of_week, to_char(start_time, 'HH24:MI') AS start_time
     FROM availability WHERE id = $1`, [availabilityId])).rows[0];
  if (!slot) throw new HttpError(404, 'Slot tidak ditemukan');
  if (rules.weekdayOf(date) !== slot.day_of_week) throw new HttpError(400, 'Tanggal tidak sesuai hari slot guru');
  const teaches = await db.query(
    'SELECT 1 FROM teacher_subjects WHERE teacher_id = $1 AND subject_id = $2 AND level = $3',
    [slot.teacher_id, lesson.subject_id, lesson.level]);
  if (!teaches.rowCount) throw new HttpError(400, 'Guru pada slot ini tidak mengajar mata pelajaran dan jenjang tersebut');
  const clash = await db.query(
    `SELECT 1 FROM lessons l JOIN availability a ON a.id = l.availability_id
     WHERE l.student_id = $1 AND l.id <> $2 AND l.status = 'scheduled'
       AND l.lesson_date = $3 AND a.start_time = $4::time`,
    [lesson.student_id, lesson.id, date, slot.start_time]);
  if (clash.rowCount) throw new HttpError(409, 'Siswa sudah punya les lain pada jam tersebut');

  try {
    const { rows } = await db.query(
      `UPDATE lessons SET availability_id = $1, teacher_id = $2, lesson_date = $3,
              status = 'scheduled', updated_at = now()
       WHERE id = $4 RETURNING id, status`,
      [slot.id, slot.teacher_id, date, lesson.id]);
    res.json(rows[0]);
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'Slot tersebut sudah terisi les lain');
    throw err;
  }
}));

module.exports = { path: '/api/admin/schedule', router };
