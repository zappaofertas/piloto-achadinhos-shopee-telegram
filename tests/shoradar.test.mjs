import test from 'node:test'; import assert from 'node:assert/strict';
import { assessCompetition, assessMetaAdSignal, parseCompetitionMeasurement, parseMetaAdMeasurement } from '../dist/shoradar.js';
import { assessOpportunity } from '../dist/opportunity.js';
import { makeOffer } from './helpers.mjs';

const NOW = new Date('2026-12-23T17:00:00Z');
const AT = '2026-12-23T12:00:00-03:00';

test('ShôRadar não medido é neutro: sem bônus, sem penalidade, registrado como não medido', () => {
  const c = assessCompetition({ productKey: 'x', collectedAt: AT }, NOW);
  assert.equal(c.measured, false);
  assert.equal(c.saturation, 'nao-medido');
  assert.equal(c.supplyScore, null);
  assert.equal(c.classDelta, 0);
  assert.ok(c.missing.some((m) => m.includes('Shopee Vídeos')));
  assert.ok(c.missing.some((m) => m.includes('referências')));
});

test('tração forte com pouca oferta sobe: 1 referência com 258 mil plays = livre + delta +1', () => {
  const c = assessCompetition({ productKey: 'tapete-pet', collectedAt: AT, referenceVideoCount: 1, referencePlaysTotal: 258573 }, NOW);
  assert.equal(c.measured, true);
  assert.equal(c.measuredReferences, true);
  assert.equal(c.measuredShopeeVideos, false);
  assert.equal(c.saturation, 'livre');
  assert.equal(c.traction, 'forte');
  assert.equal(c.classDelta, 1);
});

test('saturado perde classe: muitos vídeos Shopee + divulgadores + referências', () => {
  const c = assessCompetition({
    productKey: 'percarbonato', collectedAt: AT, sourceKind: 'terceiro-comercial',
    shopeeVideoCount: 60, shopeeVideoViewsTotal: 2_000_000, affiliatesPromoting: 1500,
    referenceVideoCount: 5, referencePlaysTotal: 1_200_000, spreadHours: 12,
  }, NOW);
  assert.ok(c.supplyScore >= 70);
  assert.equal(c.saturation, 'hipersaturado');
  assert.equal(c.classDelta, -2);
});

test('disseminação rápida em 3 perfis soma oferta (pato interativo 23/12)', () => {
  const withSpread = assessCompetition({ productKey: 'pato', collectedAt: AT, referenceVideoCount: 3, referencePlaysTotal: 182740, spreadHours: 20 }, NOW);
  const noSpread = assessCompetition({ productKey: 'pato', collectedAt: AT, referenceVideoCount: 3, referencePlaysTotal: 182740 }, NOW);
  assert.ok(withSpread.supplyScore > noSpread.supplyScore);
  assert.equal(withSpread.traction, 'media');
});

test('Meta: não medido neutro; 30+ dias é validação forte com pontos; medido sem anúncio é ausente sem penalidade', () => {
  const none = assessMetaAdSignal({ productKey: 'x', collectedAt: AT }, NOW);
  assert.equal(none.measured, false); assert.equal(none.tier, 'nao-medido'); assert.equal(none.demandPoints, 0);
  const strong = assessMetaAdSignal({ productKey: 'x', collectedAt: AT, longestDaysRunning: 45, activeAdsCount: 6, advertisersCount: 4 }, NOW);
  assert.equal(strong.tier, 'forte'); assert.equal(strong.demandPoints, 4); assert.equal(strong.countsAsEvidence, true);
  const mid = assessMetaAdSignal({ productKey: 'x', collectedAt: AT, longestDaysRunning: 20, activeAdsCount: 2, advertisersCount: 1 }, NOW);
  assert.equal(mid.tier, 'moderado'); assert.equal(mid.demandPoints, 2);
  const absent = assessMetaAdSignal({ productKey: 'x', collectedAt: AT, longestDaysRunning: 0, activeAdsCount: 0, advertisersCount: 0 }, NOW);
  assert.equal(absent.tier, 'ausente'); assert.equal(absent.demandPoints, 0);
});

test('parsers rejeitam JSON inválido/sem campos obrigatórios', () => {
  assert.equal(parseCompetitionMeasurement(''), null);
  assert.equal(parseCompetitionMeasurement('{"a":1}'), null);
  assert.ok(parseCompetitionMeasurement(JSON.stringify({ productKey: 'x', collectedAt: AT })));
  assert.equal(parseMetaAdMeasurement('não-json'), null);
  assert.ok(parseMetaAdMeasurement(JSON.stringify({ productKey: 'x', collectedAt: AT, longestDaysRunning: 10 })));
});

const base = (o = {}) => makeOffer({
  title: 'Descascador elétrico automático de legumes usb', price: 49.9, originalPrice: 99.9,
  discountPct: 50, rating: 4.9, sold: 3000, commission: 5, commissionRate: 10,
  firstSeenAt: NOW.toISOString(), lastCheckedAt: NOW.toISOString(),
  scoreComponents: { desire: 28, proof: 21, commercial: 19, freshnessRisk: 15, learning: 0, total: 83 },
  score: 83, discoveryLane: 'core', ...o,
});

test('oportunidade: saturação medida derruba descoberta e perde classe; Meta longevo soma demanda e evidência', () => {
  const saturated = assessCompetition({
    productKey: 'x', collectedAt: AT, shopeeVideoCount: 60, shopeeVideoViewsTotal: 2_000_000,
    affiliatesPromoting: 1500, referenceVideoCount: 5, referencePlaysTotal: 1_200_000, spreadHours: 12,
  }, NOW);
  const metaStrong = assessMetaAdSignal({ productKey: 'x', collectedAt: AT, longestDaysRunning: 45, activeAdsCount: 6, advertisersCount: 4 }, NOW);
  const plain = assessOpportunity(base(), { now: NOW, mechanismPosts: 0 });
  const withSat = assessOpportunity(base({ competition: saturated }), { now: NOW, mechanismPosts: 0 });
  assert.ok(withSat.dimensions.discovery < plain.dimensions.discovery);
  assert.ok(withSat.justification.some((j) => j.includes('ShôRadar')));
  assert.ok(withSat.missingEvidence.includes('tempo no ar de anúncio Meta (não medido)'));
  const withMeta = assessOpportunity(base({ metaAdSignal: metaStrong }), { now: NOW, mechanismPosts: 0 });
  assert.ok(withMeta.dimensions.demand > plain.dimensions.demand);
  assert.ok(withMeta.justification.some((j) => j.includes('Meta Ads')));
});

test('oportunidade: não medido não muda total nem classe (neutro de verdade)', () => {
  const plain = assessOpportunity(base(), { now: NOW, mechanismPosts: 0 });
  const unmeasured = assessOpportunity(base({
    competition: assessCompetition({ productKey: 'x', collectedAt: AT }, NOW),
    metaAdSignal: assessMetaAdSignal({ productKey: 'x', collectedAt: AT }, NOW),
  }), { now: NOW, mechanismPosts: 0 });
  assert.equal(unmeasured.total, plain.total);
  assert.equal(unmeasured.classification, plain.classification);
  assert.ok(unmeasured.missingEvidence.includes('concorrência/saturação ShôRadar (não medido)'));
});
