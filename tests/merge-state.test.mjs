/**
 * Merge de estado na persistência (scripts/merge-state.mjs) e a lápide
 * removedPosted — correção do retorno das msgs 264/265/266 (2026-12-31):
 * a remoção dos registros (commit 0afd4fa) foi desfeita 3 min depois
 * pelo merge 3322169, porque a união de `posted` por itemId não tinha
 * canal de exclusão e um ciclo com checkout anterior à remoção
 * ressuscitou os registros. A lápide vence a união; post novo do item
 * (postedAt posterior à remoção) é legítimo e sobrevive.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeStates } from '../scripts/merge-state.mjs';

const rec = (postedAt, msg) => ({ postedAt, telegramMessageId: msg, title: 'oferta' });
const tomb = (removedAt, msg) => ({ removedAt, telegramMessageId: msg, reason: 'repetição apagada do canal' });

// Os 3 casos reais: removidos em 0afd4fa (17:42:04Z), ressuscitados
// pelo merge 3322169 a partir de um estado local anterior à remoção.
const REAIS = [
  ['58256558801', '2026-12-31T13:40:05.410Z', 264],
  ['40283899492', '2026-12-31T13:55:10.450Z', 265],
  ['22199141769', '2026-12-31T16:55:17.832Z', 266],
];

test('lápide do remoto vence a união: registro removido não ressuscita', () => {
  const local = { posted: {}, removedPosted: {} };
  const remote = { posted: {}, removedPosted: {} };
  for (const [itemId, postedAt, msg] of REAIS) {
    local.posted[itemId] = rec(postedAt, msg); // ciclo velho ainda tinha
    remote.removedPosted[itemId] = tomb('2026-12-31T17:42:04.000Z', msg); // remoto removeu
  }
  const merged = mergeStates(local, remote);
  for (const [itemId] of REAIS) {
    assert.equal(merged.posted[itemId], undefined, `${itemId} ressuscitou`);
    assert.ok(merged.removedPosted[itemId], `${itemId} perdeu a lápide`);
  }
});

test('lápide do local também vence (remoção feita pelo lado que persistiu)', () => {
  const local = { posted: {}, removedPosted: { x1: tomb('2026-12-31T17:42:04.000Z', 264) } };
  const remote = { posted: { x1: rec('2026-12-31T13:40:05.410Z', 264) }, removedPosted: {} };
  const merged = mergeStates(local, remote);
  assert.equal(merged.posted.x1, undefined);
});

test('post novo do item (postedAt depois da remoção) sobrevive à lápide', () => {
  const local = { posted: { x1: rec('2027-02-05T10:00:00.000Z', 300) }, removedPosted: {} };
  const remote = { posted: {}, removedPosted: { x1: tomb('2026-12-31T17:42:04.000Z', 264) } };
  const merged = mergeStates(local, remote);
  assert.ok(merged.posted.x1, 'post legítimo novo foi apagado pela lápide');
});

test('união normal segue valendo: postado de qualquer lado é preservado', () => {
  const local = { posted: { a: rec('2026-12-31T10:00:00.000Z', 1) }, removedPosted: {} };
  const remote = { posted: { b: rec('2026-12-31T11:00:00.000Z', 2) }, removedPosted: {} };
  const merged = mergeStates(local, remote);
  assert.ok(merged.posted.a && merged.posted.b);
});
