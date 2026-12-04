const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePassword, hashPassword, verifyPassword } = require('../src/security/password');

test('password valid memenuhi semua aturan', () => {
  assert.equal(validatePassword('Abcdef1!').ok, true);
  assert.equal(validatePassword('Sandi#Kuat2026').ok, true);
});

test('password ditolak jika kurang satu aturan', () => {
  assert.equal(validatePassword('abcdef1!').ok, false, 'tanpa kapital');
  assert.equal(validatePassword('ABCDEF1!').ok, false, 'tanpa huruf kecil');
  assert.equal(validatePassword('Abcdefg!').ok, false, 'tanpa angka');
  assert.equal(validatePassword('Abcdefg1').ok, false, 'tanpa simbol');
});

test('batas panjang 8-255 karakter', () => {
  assert.equal(validatePassword('Ab1!xyz').ok, false, '7 karakter');
  assert.equal(validatePassword('Ab1!xyzq').ok, true, '8 karakter');
  const long = 'Ab1!' + 'x'.repeat(251);
  assert.equal(long.length, 255);
  assert.equal(validatePassword(long).ok, true, '255 karakter');
  assert.equal(validatePassword(long + 'x').ok, false, '256 karakter');
});

test('spasi bukan simbol dan nilai non-string ditolak', () => {
  assert.equal(validatePassword('Abcdef1 ').ok, false);
  assert.equal(validatePassword(undefined).ok, false);
  assert.equal(validatePassword(12345678).ok, false);
});

test('hash tidak menyimpan teks asli dan dapat diverifikasi', async () => {
  const hash = await hashPassword('Abcdef1!');
  assert.notEqual(hash, 'Abcdef1!');
  assert.equal(await verifyPassword('Abcdef1!', hash), true);
  assert.equal(await verifyPassword('Abcdef1?', hash), false);
});

test('karakter setelah 72 byte tetap memengaruhi hash', async () => {
  const base = 'Ab1!' + 'x'.repeat(100);
  const hash = await hashPassword(base + 'a');
  assert.equal(await verifyPassword(base + 'b', hash), false);
});
