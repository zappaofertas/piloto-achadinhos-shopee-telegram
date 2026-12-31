/** Auditoria 2026-12-31 (regra 29 do AGENTS.md): o robô repetiu no
 * Telegram os produtos de 24/12 porque a janela de dedup era de 7
 * dias exatos e os 3 casos venceram por minutos/horas:
 * - msg 264: espelho LED p/ carro, MESMO título/produto da msg 236
 *   (itemId diferente), 7d02h45 depois;
 * - msg 265: lixeira c/ sensor, mesmo mecanismo da msg 237,
 *   7d02h30 depois;
 * - msg 266: fita LED RGB, mesmo mecanismo/categoria da msg 241,
 *   7d00h18 depois — e o título NÃO é similar (0,3): só a memória
 *   de mecanismo pega.
 * As 3 mensagens foram apagadas do canal (workflow apagar-mensagem
 * 53007440152, 3/3) e a memória anti-repetição subiu para 30 dias:
 * título idêntico/similar OU mesmo mecanismo em 30 dias = bloqueio
 * duro. Dados abaixo são os reais de data/state.json (24 e 31/12). */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DEDUP_DAYS,
  MECHANISM_MEMORY_DAYS,
  dedupReason,
  isDuplicateById,
  isDuplicateByTitle,
  isSimilarTitle,
  mechanismCapReason,
  mechanismOf,
} from '../dist/dedup.js';
import { emptyState } from '../dist/state.js';
import { makeOffer } from './helpers.mjs';

const DAY = 24 * 60 * 60 * 1000;

const ESPELHO = {
  postedId: '23293631183',
  title: 'Espelho com led para carro para maquiagem recarregável retrovisor visor com luz 3 tonalidades',
  postedAt: '2026-12-24T10:55:17.679Z', // msg 236
  candId: '58256558801', // msg 264
  now: '2026-12-31T13:40:05.410Z',
};
const LIXEIRA = {
  postedId: '23095162038',
  title: 'Lixeira com Sensor Automático 16L Recarregável Abertura Inteligente para Cozinha Banheiro Quarto Escritório',
  postedAt: '2026-12-24T11:25:09.542Z', // msg 237
  candId: '40283899492', // msg 265
  candTitle: 'Lixeira Com Sensor Automática Inteligente 3 Modos Toque Abertura Silenciosa Anti Odor Quarto Banheiro',
  now: '2026-12-31T13:55:10.450Z',
};
const LED = {
  postedId: '58212391709',
  title: 'HiGooGoo Fita LED Neon RGB 10 Metros IP65 Fita de LED Flexível Decoração de Natal',
  postedAt: '2026-12-24T16:36:44.731Z', // msg 241
  candId: '22199141769', // msg 266
  candTitle: "Fita LED RGB Digital  com Controle, 133 Efeitos, Bivolt 12V, 5m à Prova d'Água, Múltiplo Efeitos",
  now: '2026-12-31T16:55:17.832Z',
};

function stateCom(postedId, title, postedAt) {
  const state = emptyState();
  state.posted[postedId] = { postedAt, price: 50, title };
  return state;
}

test('janela padrão é 30 dias (produto e mecanismo)', () => {
  assert.equal(DEFAULT_DEDUP_DAYS, 30);
  assert.equal(MECHANISM_MEMORY_DAYS, 30);
});

test('CASO REAL 264: espelho LED — título idêntico, outro itemId, 7d depois -> bloqueia (janela de 7 deixava passar)', () => {
  const titles = [{ itemId: ESPELHO.postedId, title: ESPELHO.title, postedAt: ESPELHO.postedAt }];
  const now = new Date(ESPELHO.now);
  // A fresta: com a janela antiga de 7 dias o título já tinha vencido.
  assert.equal(isDuplicateByTitle(ESPELHO.title, titles, 7, 0.6, now), false);
  // Com a memória de 30 dias é duplicata dura, por título E por mecanismo.
  assert.equal(isDuplicateByTitle(ESPELHO.title, titles, DEFAULT_DEDUP_DAYS, 0.6, now), true);
  const state = stateCom(ESPELHO.postedId, ESPELHO.title, ESPELHO.postedAt);
  const cand = makeOffer({ itemId: ESPELHO.candId, title: ESPELHO.title });
  assert.match(dedupReason(cand, state, titles, undefined, now), /similar/);
  assert.match(mechanismCapReason(cand, state, now), /cooldown mecanismo espelho-led.*memória anti-repetição de 30 dias/);
});

test('CASO REAL 265: lixeira c/ sensor — mesmo mecanismo da msg 237, 7d depois -> bloqueia', () => {
  assert.equal(mechanismOf({ title: LIXEIRA.title }), 'lixeira-sensor');
  assert.equal(mechanismOf({ title: LIXEIRA.candTitle }), 'lixeira-sensor');
  const state = stateCom(LIXEIRA.postedId, LIXEIRA.title, LIXEIRA.postedAt);
  const titles = [{ itemId: LIXEIRA.postedId, title: LIXEIRA.title, postedAt: LIXEIRA.postedAt }];
  const cand = makeOffer({ itemId: LIXEIRA.candId, title: LIXEIRA.candTitle });
  const now = new Date(LIXEIRA.now);
  assert.match(dedupReason(cand, state, titles, undefined, now), /similar|cooldown mecanismo lixeira-sensor/);
  assert.match(mechanismCapReason(cand, state, now), /cooldown mecanismo lixeira-sensor.*memória anti-repetição de 30 dias/);
});

test('CASO REAL 266: fita LED — título NÃO similar, mesmo mecanismo led da msg 241, 7d depois -> bloqueia pelo mecanismo', () => {
  // O título sozinho não pegava (similaridade 0,3 < 0,6): era a fresta.
  assert.equal(isSimilarTitle(LED.candTitle, LED.title), false);
  assert.equal(mechanismOf({ title: LED.title }), 'led');
  assert.equal(mechanismOf({ title: LED.candTitle }), 'led');
  const state = stateCom(LED.postedId, LED.title, LED.postedAt);
  const titles = [{ itemId: LED.postedId, title: LED.title, postedAt: LED.postedAt }];
  const cand = makeOffer({ itemId: LED.candId, title: LED.candTitle });
  const now = new Date(LED.now);
  assert.match(dedupReason(cand, state, titles, undefined, now), /cooldown mecanismo led.*memória anti-repetição de 30 dias/);
});

test('mecanismo libera fora da memória: último post há 31 dias -> sem bloqueio', () => {
  const state = stateCom(LED.postedId, LED.title, '2026-11-30T16:36:44.731Z');
  const cand = makeOffer({ itemId: LED.candId, title: LED.candTitle });
  const now = new Date(LED.now);
  assert.equal(mechanismCapReason(cand, state, now), null);
  assert.equal(dedupReason(cand, state, [], undefined, now), null);
});

test('janela padrão (30d) de itemId: bloqueia aos 8 e 29 dias; libera aos 31', () => {
  const now = new Date('2026-12-31T12:00:00.000Z');
  const state = emptyState();
  state.posted['a'] = { postedAt: new Date(now.getTime() - 8 * DAY).toISOString(), price: 50 };
  state.posted['b'] = { postedAt: new Date(now.getTime() - 29 * DAY).toISOString(), price: 50 };
  state.posted['c'] = { postedAt: new Date(now.getTime() - 31 * DAY).toISOString(), price: 50 };
  assert.equal(isDuplicateById('a', state, undefined, now), true);
  assert.equal(isDuplicateById('b', state, undefined, now), true);
  assert.equal(isDuplicateById('c', state, undefined, now), false);
});
