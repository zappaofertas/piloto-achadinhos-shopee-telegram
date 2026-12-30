/**
 * Correção do inbox 2026-12-30 (destrave dos validados).
 *
 * Bug: `processValidatedInbox` transformava TODO desfecho que não era
 * "enfileirado" em `discarded` PERMANENTE — inclusive bloqueios de
 * tempo/capacidade e erro transitório da API, que não são rejeição do
 * produto. Em 25–26/12 isso matou 4 caronas fortes:
 *  - copo automotivo (1.149 comentários): cota de 4 caronas/dia;
 *  - piscina estrutural: teto de fila do balde genérico 'outros'
 *    (não existia regra de mecanismo para piscina);
 *  - desincrustante e esterilizador UV: erro GraphQL [10000] da API.
 *
 * Correção: desfecho repetível mantém a entrada `pending` (com
 * lastOutcome/lastAttemptAt/attempts) e o portão é reavaliado a cada
 * ciclo; rejeição de mérito segue `discarded`. Taxonomia ganha
 * mecanismos próprios `piscina-estrutural` e `desincrustante`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRetryableInboxOutcome, processValidatedInbox } from '../dist/run.js';
import { broadCategoryOf, mechanismOf } from '../dist/dedup.js';
import { emptyState } from '../dist/state.js';
import { makeOffer, makeTempDir, MockShopeeClient, spDate, testConfig } from './helpers.mjs';

const NOW = spDate(2026, 12, 30, 14, 0);

/** Entrada forte (mesma forma da que enfileirou no teste de 23/12). */
function strongEntry(over = {}) {
  return {
    id: 'entrada-teste', status: 'pending', searchKeyword: 'tapete gelado pet',
    terms: ['tapete gelado'], tier: 'outlier', plays: 258573, comments: 12935,
    profileMedianPlays: 100000, form: true, mechanism: true, imageDescription: true,
    curatedProfile: true, referenceProfile: 'achadinhos',
    publishedAt: '2026-12-29T10:00:00-03:00', snapshotAt: '2026-12-30T09:10:00-03:00',
    referenceTitle: 'Tapete Gelado Refrescante Pet', referenceForm: 'tapete gelado pet',
    referenceMechanism: 'gel refrescante pet', referenceImageDescription: 'tapete gelado pet cachorro',
    distinctiveFeatures: ['gelado', 'refrescante'],
    ...over,
  };
}

function writeInbox(dir, entries) {
  const inboxPath = join(dir, 'inbox.json');
  writeFileSync(inboxPath, JSON.stringify(entries));
  return inboxPath;
}
const readSaved = (p) => JSON.parse(readFileSync(p, 'utf-8'));

test('isRetryableInboxOutcome: tempo/capacidade/erro sim, mérito não', () => {
  assert.equal(isRetryableInboxOutcome('erro na busca: Shopee Open API erro GraphQL: error [10000]: System Error'), true);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: limite de caronas validadas: 4/dia'), true);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: limite zona provável-bom: 1/dia'), true);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: limite Shopee Vídeos: 1 carona/dia dentro da cota validada de 20%'), true);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: cota expansão fase 5: tiktok já tem 1 candidato/dia'), true);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: fila: mecanismo outros já tem 2 ofertas'), true);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: teto mecanismo led: 1 post(s) hoje (máx 1/dia)'), true);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: cooldown mecanismo led: último post há 10h (mínimo 48h entre posts do mesmo mecanismo)'), true);
  // Mérito: descarte definitivo.
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: desconto 0% abaixo do mínimo 10%'), false);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: preço R$ 5.00 fora da faixa R$ 15–1000'), false);
  assert.equal(isRetryableInboxOutcome('nenhum candidato passou: vendas 1 abaixo de 100'), false);
  assert.equal(isRetryableInboxOutcome('sem anúncio com termos de fidelidade na busca'), false);
  assert.equal(isRetryableInboxOutcome('enfileirado item 123 camada outlier'), false);
});

test('erro da API na busca: entrada segue pending e conta tentativas', async () => {
  const dir = makeTempDir();
  const inboxPath = writeInbox(dir, [strongEntry()]);
  const client = new MockShopeeClient({ failSearch: new Error('Shopee Open API erro GraphQL: error [10000]: System Error') });
  const state = emptyState();
  const logs = [];
  const queued = await processValidatedInbox({
    cfg: testConfig(), client, state, now: NOW, log: (m) => logs.push(m), inboxPath, dryRun: false,
  });
  assert.equal(queued, 0);
  let saved = readSaved(inboxPath);
  assert.equal(saved[0].status, 'pending');
  assert.match(saved[0].lastOutcome, /^erro na busca:/);
  assert.equal(saved[0].attempts, 1);
  assert.equal(saved[0].lastAttemptAt, NOW.toISOString());
  assert.equal(saved[0].consumedAt, undefined);
  assert.ok(logs.some((l) => l.includes('segurada para nova tentativa')), logs.join('\n'));
  // Próximo ciclo tenta de novo (não virou sentença): attempts soma.
  await processValidatedInbox({
    cfg: testConfig(), client, state, now: NOW, log: () => {}, inboxPath, dryRun: false,
  });
  saved = readSaved(inboxPath);
  assert.equal(saved[0].status, 'pending');
  assert.equal(saved[0].attempts, 2);
});

test('cota de caronas do dia: entrada segue pending (caso copo, 25/12)', async () => {
  const dir = makeTempDir();
  const inboxPath = writeInbox(dir, [strongEntry()]);
  const state = emptyState();
  for (let i = 0; i < 4; i++) {
    state.posted[`v${i}`] = {
      postedAt: spDate(2026, 12, 30, 8, i * 10).toISOString(),
      price: 50, title: `Produto Validado Anterior ${i}`, discoveryLane: 'validated',
    };
  }
  const offer = makeOffer({ itemId: '777', title: 'Tapete Gelado Refrescante Para Pet Cachorro Gato Grande' });
  const client = new MockShopeeClient({ search: [offer] });
  const queued = await processValidatedInbox({
    cfg: testConfig(), client, state, now: NOW, log: () => {}, inboxPath, dryRun: false,
  });
  assert.equal(queued, 0);
  assert.equal(state.queue.length, 0);
  const saved = readSaved(inboxPath);
  assert.equal(saved[0].status, 'pending');
  assert.match(saved[0].lastOutcome, /limite de caronas validadas/);
  assert.equal(saved[0].attempts, 1);
  assert.equal(saved[0].consumedAt, undefined);
});

test('teto de fila do mecanismo: entrada segue pending (caso piscina, 26/12)', async () => {
  const dir = makeTempDir();
  const entry = {
    id: 'piscina-teste', status: 'pending', searchKeyword: 'piscina estrutural armação retangular',
    terms: ['piscina estrutural mor', 'piscina armação 1000 litros'], tier: 'recent',
    plays: 0, comments: 218, profileMedianPlays: 0, form: true, mechanism: true,
    imageDescription: true, curatedProfile: true, referenceProfile: 'promosdanaila',
    source: 'reference-profile',
    publishedAt: '2026-12-21T11:01:32-03:00', snapshotAt: '2026-12-25T16:24:41-03:00',
    referenceTitle: 'Piscina Estrutural Armação Retangular', referenceForm: 'piscina estrutural retangular',
    referenceMechanism: 'armação desmontável tubos', referenceImageDescription: 'piscina retangular armação lona azul',
    distinctiveFeatures: ['armação', 'retangular'],
    commentSamples: ['Eu quero', 'Quero', 'Eu quero manda o link', 'Me dá o link', 'Quero o link por favor'],
  };
  const inboxPath = writeInbox(dir, [entry]);
  const state = emptyState();
  // Fila já tem 1 oferta do mesmo mecanismo (teto de fila = 1).
  state.queue = [makeOffer({ itemId: '555', title: 'Piscina Desmontável Retangular 2000 Litros' })];
  const candidate = makeOffer({
    itemId: '556', title: 'Piscina Estrutural Mor 1000 Litros Armação',
    price: 217.9, originalPrice: 399.9, discountPct: 45, sold: 1400, rating: 4.9,
  });
  const client = new MockShopeeClient({ search: [candidate] });
  const queued = await processValidatedInbox({
    cfg: testConfig(), client, state, now: spDate(2026, 12, 26, 9, 40), log: () => {}, inboxPath, dryRun: false,
  });
  assert.equal(queued, 0);
  const saved = readSaved(inboxPath);
  assert.equal(saved[0].status, 'pending');
  assert.match(saved[0].lastOutcome, /fila: mecanismo piscina-estrutural/);
  assert.equal(saved[0].attempts, 1);
});

test('rejeição por piso (preço fora da faixa): discarded definitivo', async () => {
  const dir = makeTempDir();
  const inboxPath = writeInbox(dir, [strongEntry()]);
  const offer = makeOffer({
    itemId: '778', title: 'Tapete Gelado Refrescante Para Pet Cachorro Gato Grande',
    price: 5, originalPrice: 99.9, discountPct: 95,
  });
  const client = new MockShopeeClient({ search: [offer] });
  const state = emptyState();
  const queued = await processValidatedInbox({
    cfg: testConfig(), client, state, now: NOW, log: () => {}, inboxPath, dryRun: false,
  });
  assert.equal(queued, 0);
  const saved = readSaved(inboxPath);
  assert.equal(saved[0].status, 'discarded');
  assert.match(saved[0].outcome, /preço .* fora da faixa/);
  assert.ok(saved[0].consumedAt);
  assert.equal(saved[0].attempts, undefined);
});

test('sucesso segue enfileirando e marcando queued', async () => {
  const dir = makeTempDir();
  const inboxPath = writeInbox(dir, [strongEntry()]);
  const offer = makeOffer({ itemId: '777', title: 'Tapete Gelado Refrescante Para Pet Cachorro Gato Grande' });
  const client = new MockShopeeClient({ search: [offer] });
  const state = emptyState();
  const queued = await processValidatedInbox({
    cfg: testConfig(), client, state, now: NOW, log: () => {}, inboxPath, dryRun: false,
  });
  assert.equal(queued, 1);
  assert.equal(state.queue.length, 1);
  const saved = readSaved(inboxPath);
  assert.equal(saved[0].status, 'queued');
  assert.match(saved[0].outcome, /^enfileirado/);
  assert.ok(saved[0].consumedAt);
});

test('taxonomia: piscina estrutural e desincrustante têm mecanismo próprio', () => {
  assert.equal(mechanismOf({ title: 'Piscina Estrutural Mor 1000 Litros Armação' }), 'piscina-estrutural');
  assert.equal(mechanismOf({ title: 'Piscina Desmontável Retangular 2000 Litros' }), 'piscina-estrutural');
  assert.equal(mechanismOf({ title: 'Piscina Estrutural 1500L Retangular Tubos Brancos Lona Azul' }), 'piscina-estrutural');
  assert.equal(mechanismOf({ title: 'Desincrustante Ácido para Azulejo e Piso 5 Litros' }), 'desincrustante');
  assert.equal(mechanismOf({ title: 'Desincrustante Limpa Rejunte Encardido Concentrado' }), 'desincrustante');
  assert.equal(broadCategoryOf({ title: 'Piscina Estrutural Mor 1000 Litros' }), 'casa');
  assert.equal(broadCategoryOf({ title: 'Desincrustante Ácido 5L' }), 'casa');
});
