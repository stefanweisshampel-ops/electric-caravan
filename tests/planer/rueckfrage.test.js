// Rückfrage beim Speichern von „Durchfahrt möglich“ (Block <rueckfrage> in app.js): Wann wird gefragt?
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../../app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const block = /\/\/ <rueckfrage>\n([\s\S]*?)\/\/ <\/rueckfrage>/.exec(app)[1];
const mussFragen = new Function('korrigiert', block + '\nreturn mussFragen;')((s) => !!(s.korr && s.korr.status));
const mine = (status, t = '2026-12-01T10:00:00Z') => ({ status, t });

test('Nur bei neuer Durchfahrt', () => {
  assert.equal(mussFragen({}, 'ja'), true);
  assert.equal(mussFragen({ mine: mine('eng') }, 'ja'), true);
  assert.equal(mussFragen({ mine: mine('ja') }, 'ja'), false); // nur die Notiz geändert
  for (const k of ['rangieren', 'eng', 'nein', 'ungeeignet']) assert.equal(mussFragen({}, k), false);
});

test('Eigene Durchfahrt von vor einer Korrektur: neu fragen, sonst würde eine geänderte Notiz sie wieder grün machen', () => {
  const korr = { status: 'eng', ab: '2026-12-29' };
  assert.equal(mussFragen({ korr, mine: mine('ja') }, 'ja'), true);
  assert.equal(mussFragen({ korr, mine: mine('ja', '2026-12-30T08:00:00Z') }, 'ja'), false);
});
