/** Auditoria 2026-12-23 — P0+P1+P2 implementados. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isCommodityTitle, scoreBreakdown } from '../dist/scoring.js';
import { mechanismCapReason, mechanismOf, queueCapReason } from '../dist/dedup.js';
import { classifyValidatedTier, genericFeedCapReason, processValidatedInbox, runCycle, telegramApprovalBlocks } from '../dist/run.js';
import { assessIdentification } from '../dist/identification.js';
import { emptyState, loadState, saveState } from '../dist/state.js';
import { loadConfig } from '../dist/config.js';
import { makeOffer, makeMockSender, makeTempDir, MockShopeeClient, setupPaths, spDate, testConfig } from './helpers.mjs';

const NOW = spDate(2026, 12, 23, 10, 0);

test('frescor fora do score: item velho e item novo têm o MESMO total', () => {
  const base = { title: 'Descascador elétrico automático legumes', price: 49.9, originalPrice: 99.9, discountPct: 50, sold: 1200, rating: 4.8, commission: 4.99, commissionRate: 10 };
  const fresh = scoreBreakdown({ ...base, firstSeenAt: NOW.toISOString(), nowIso: NOW.toISOString() });
  const old = scoreBreakdown({ ...base, firstSeenAt: '2026-12-01T10:00:00.000Z', nowIso: NOW.toISOString() });
  assert.equal(fresh.freshnessRisk, 15);
  assert.equal(old.freshnessRisk, 0);
  assert.equal(fresh.total, old.total);
});

test('desejo sem sinal externo é limitado a 20 (título não é desejo)', () => {
  const b = scoreBreakdown({ title: 'Projetor galaxia led rgb sensor pet presente', price: 49.9, originalPrice: 99.9, discountPct: 50, sold: 10, rating: 4.8, commission: 0.5, commissionRate: 1 });
  assert.ok(b.desire <= 20, `desire ${b.desire}`);
});

test('commodity por mecanismo: "Rodos Mop" e moedor de café não furam', () => {
  assert.equal(isCommodityTitle('Rodos Mop Mágico Giratório Limpeza'), true);
  assert.equal(isCommodityTitle('Moedor de Café Elétrico Inox'), true);
  assert.equal(isCommodityTitle('Máquina de Cortar Cabelo Profissional'), true);
  assert.equal(isCommodityTitle('Descascador elétrico automático legumes'), false);
  assert.equal(mechanismOf({ title: 'Máquina de Cortar Cabelo Kemei 2299' }), 'cabelo-barba');
  assert.equal(mechanismOf({ title: 'Máquina de Barbear Kemei 6558' }), 'cabelo-barba');
});

test("'outros' tem teto: 2/dia postados e 2 na fila", () => {
  const state = emptyState();
  for (const [id, h] of [['1', 8], ['2', 9]]) {
    state.posted[id] = { postedAt: spDate(2026, 12, 23, h).toISOString(), price: 50, title: `Produto Sem Regra ${id}` };
  }
  const offer = makeOffer({ itemId: '3', title: 'Produto Sem Regra Novo XYZ' });
  assert.match(mechanismCapReason(offer, state, NOW), /outros/);
  const q = [makeOffer({ itemId: 'a', title: 'Produto Sem Regra A' }), makeOffer({ itemId: 'b', title: 'Produto Sem Regra B' })];
  assert.match(queueCapReason(offer, q), /outros/);
});

test('zona provável-bom: provável >= 50 + distintivo + outlier vira provavel', () => {
  const cfg = loadConfig({ VALIDATED_PRODUCT: 'true', VALIDATED_TIER: 'outlier', VALIDATED_PLAYS: '677479', VALIDATED_COMMENTS: '6554', VALIDATED_FORM: 'true', VALIDATED_MECHANISM: 'true', VALIDATED_IMAGE_DESCRIPTION: 'true' });
  const reference = { title: 'Boneca enfermeira dedo', form: 'boneca mesa', mechanism: 'aperta cabeca levanta dedo', imageDescription: 'boneca de mesa', distinctiveFeatures: ['dedo do meio'] };
  const candidate = { title: 'Boneca Enfermeira Dedo do Meio Presente Engraçado', imageDescription: 'boneca de mesa dedo do meio', checks: { form: true, mechanism: false, imageDescription: null }, observedFeatures: ['dedo do meio'] };
  const assessment = assessIdentification(reference, candidate);
  // mecanismo divergente = mismatch -> não é provável-bom
  assert.equal(classifyValidatedTier(cfg, NOW, assessment), 'adjacent');
  const candidate2 = { ...candidate, checks: { form: true, mechanism: null, imageDescription: null } };
  const a2 = assessIdentification(reference, candidate2);
  assert.equal(a2.level, 'provavel');
  assert.ok(a2.score >= 50, `score ${a2.score}`);
  assert.equal(classifyValidatedTier(cfg, NOW, a2), 'provavel');
});

test('aprovação de Telegram do motor trava a postagem', () => {
  const offer = makeOffer({ itemId: 'x' });
  offer.opportunity = { approvals: { distribution: { telegram: { status: 'rejeitado' } } } };
  assert.equal(telegramApprovalBlocks(offer), true);
  offer.opportunity.approvals.distribution.telegram.status = 'aprovado';
  assert.equal(telegramApprovalBlocks(offer), false);
});

test('feed genérico: teto de 30% dos posts do dia', () => {
  const state = emptyState();
  for (let i = 0; i < 6; i++) {
    state.posted[`p${i}`] = { postedAt: spDate(2026, 12, 23, 8, i).toISOString(), price: 50, title: `Produto ${i}`, category: 'keyword qualquer' };
  }
  state.posted['f1'] = { postedAt: spDate(2026, 12, 23, 8, 30).toISOString(), price: 50, title: 'Feed 1', category: 'feed top performance vendidos' };
  state.posted['f2'] = { postedAt: spDate(2026, 12, 23, 8, 31).toISOString(), price: 50, title: 'Feed 2', category: 'feed top performance vendidos' };
  const feedOffer = makeOffer({ itemId: 'f3', keyword: 'feed top performance vendidos', category: 'feed top performance vendidos' });
  assert.match(genericFeedCapReason(feedOffer, state, [], NOW), /30%/);
  const kwOffer = makeOffer({ itemId: 'k1', keyword: 'descascador abacaxi', category: 'descascador abacaxi' });
  assert.equal(genericFeedCapReason(kwOffer, state, [], NOW), null);
});

test('inbox automático: ciclo consome entrada e enfileira a carona', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir, ['achadinhos']);
  const inboxPath = join(dir, 'inbox.json');
  writeFileSync(inboxPath, JSON.stringify([{
    id: 'tapete-teste', status: 'pending', searchKeyword: 'tapete gelado pet',
    terms: ['tapete gelado'], tier: 'outlier', plays: 258573, comments: 12935,
    profileMedianPlays: 100000, form: true, mechanism: true, imageDescription: true,
    curatedProfile: true, referenceProfile: 'achadinhos',
    publishedAt: '2026-12-22T10:00:00-03:00', snapshotAt: '2026-12-23T09:10:00-03:00',
    referenceTitle: 'Tapete Gelado Refrescante Pet', referenceForm: 'tapete gelado pet',
    referenceMechanism: 'gel refrescante pet', referenceImageDescription: 'tapete gelado pet cachorro',
    distinctiveFeatures: ['gelado', 'refrescante'],
  }]));
  const offer = makeOffer({ itemId: '777', title: 'Tapete Gelado Refrescante Para Pet Cachorro Gato Grande' });
  const client = new MockShopeeClient({ search: [offer] });
  const state = emptyState();
  const queued = await processValidatedInbox({
    cfg: testConfig(), client, state, now: NOW, log: () => {}, inboxPath, dryRun: false,
  });
  assert.equal(queued, 1);
  assert.equal(state.queue.length, 1);
  assert.equal(state.queue[0].validatedTier, 'outlier');
  const saved = JSON.parse((await import('node:fs')).readFileSync(inboxPath, 'utf-8'));
  assert.equal(saved[0].status, 'queued');
});

test('ciclo com inbox vazio roda normal (sem regressão)', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir, ['descascador abacaxi espiral']);
  saveState(emptyState(), paths.statePath);
  const client = new MockShopeeClient({ search: [makeOffer({ itemId: '88' })] });
  const r = await runCycle({ ...paths, inboxPath: join(dir, 'nao-existe.json'), now: NOW, log: () => {}, cfg: testConfig(), client, sender: makeMockSender() });
  assert.ok(r.queued >= 0);
  assert.ok(loadState(paths.statePath));
});
