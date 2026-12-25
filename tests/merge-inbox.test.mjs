/**
 * Merge do inbox de validados na persistência do ciclo (correção do
 * deadlock, 2026-12-25): quando o push do estado perde a corrida para
 * um commit manual, o workflow une o inbox local (com o consumo que o
 * ciclo marcou) ao inbox remoto (com entradas novas) sem perder nenhum
 * dos lados — scripts/merge-inbox.mjs, no padrão do merge-state.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeInboxEntries } from '../scripts/merge-inbox.mjs';

const pendente = (id) => ({ id, status: 'pending', searchKeyword: `kw ${id}` });
const consumida = (id, status, consumedAt) => ({
  id, status, searchKeyword: `kw ${id}`, consumedAt, outcome: `outcome ${id}`,
});

test('consumo local vence pendente remoto (não ressuscita entrada processada)', () => {
  const local = [consumida('a', 'discarded', '2026-12-25T22:00:00.000Z'), pendente('b')];
  const remote = [pendente('a'), pendente('b')];
  const merged = mergeInboxEntries(local, remote);
  assert.equal(merged.find((e) => e.id === 'a').status, 'discarded');
  assert.equal(merged.find((e) => e.id === 'b').status, 'pending');
});

test('entrada nova do remoto (commit manual) é preservada', () => {
  const local = [consumida('a', 'queued', '2026-12-25T22:00:00.000Z')];
  const remote = [pendente('a'), pendente('nova-manual')];
  const merged = mergeInboxEntries(local, remote);
  assert.deepEqual(merged.map((e) => e.id), ['a', 'nova-manual']);
  assert.equal(merged[0].status, 'queued');
});

test('consumido nos dois lados: vence o consumedAt mais recente', () => {
  const local = [consumida('a', 'discarded', '2026-12-25T20:00:00.000Z')];
  const remote = [consumida('a', 'queued', '2026-12-25T21:00:00.000Z')];
  assert.equal(mergeInboxEntries(local, remote)[0].status, 'queued');
  const local2 = [consumida('a', 'queued', '2026-12-25T23:00:00.000Z')];
  assert.equal(mergeInboxEntries(local2, remote)[0].status, 'queued');
  assert.equal(mergeInboxEntries(local2, remote)[0].consumedAt, '2026-12-25T23:00:00.000Z');
});

test('pendente nos dois lados: vence o remoto (edição manual mais nova)', () => {
  const local = [{ ...pendente('a'), searchKeyword: 'kw velha' }];
  const remote = [{ ...pendente('a'), searchKeyword: 'kw editada' }];
  assert.equal(mergeInboxEntries(local, remote)[0].searchKeyword, 'kw editada');
});

test('pendente só no local NÃO ressuscita (foi removida no remoto); consumida só no local fica', () => {
  const local = [pendente('removida'), consumida('processada', 'discarded', '2026-12-25T22:00:00.000Z')];
  const remote = [pendente('outra')];
  const merged = mergeInboxEntries(local, remote);
  assert.deepEqual(merged.map((e) => e.id), ['outra', 'processada']);
});
