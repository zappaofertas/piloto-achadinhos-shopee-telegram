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

test('pendente nos dois lados: tentativas do ciclo não se perdem na corrida (correção 2026-12-30)', () => {
  // Caso real do ciclo 52844465284: o ciclo segurou a entrada para nova
  // tentativa (attempts=1 + lastOutcome), um commit manual venceu a
  // corrida e o merge "remoto vence" apagou a contabilidade.
  const local = [{
    ...pendente('a'), attempts: 1,
    lastOutcome: 'erro na busca: Shopee Open API erro GraphQL: error [10000]: System Error',
    lastAttemptAt: '2026-12-30T21:34:22.000Z',
  }];
  const remote = [{ ...pendente('a'), searchKeyword: 'kw editada' }];
  const merged = mergeInboxEntries(local, remote)[0];
  assert.equal(merged.searchKeyword, 'kw editada'); // base continua o remoto
  assert.equal(merged.attempts, 1);
  assert.match(merged.lastOutcome, /^erro na busca:/);
  assert.equal(merged.lastAttemptAt, '2026-12-30T21:34:22.000Z');
  // Remoto com MAIS tentativas: fica a contabilidade do remoto.
  const local2 = [{ ...pendente('a'), attempts: 1, lastOutcome: 'x', lastAttemptAt: '2026-12-30T10:00:00.000Z' }];
  const remote2 = [{ ...pendente('a'), attempts: 3, lastOutcome: 'y', lastAttemptAt: '2026-12-30T12:00:00.000Z' }];
  const merged2 = mergeInboxEntries(local2, remote2)[0];
  assert.equal(merged2.attempts, 3);
  assert.equal(merged2.lastOutcome, 'y');
});

test('pendente só no local NÃO ressuscita (foi removida no remoto); consumida só no local fica', () => {
  const local = [pendente('removida'), consumida('processada', 'discarded', '2026-12-25T22:00:00.000Z')];
  const remote = [pendente('outra')];
  const merged = mergeInboxEntries(local, remote);
  assert.deepEqual(merged.map((e) => e.id), ['outra', 'processada']);
});
