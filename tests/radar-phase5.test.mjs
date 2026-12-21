import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPANSION_SOURCES, TREND_NEEDS, assessExpansionSignal,
  assessExpansionSourcePromotion, classifyTrendNeed,
  expansionQuotaReason, expansionSourceById, expansionSourceScore,
} from '../dist/expansion.js';
import { loadConfig } from '../dist/config.js';
import { classifyValidatedTier, validatedLimitReason } from '../dist/run.js';
import { assessOpportunity } from '../dist/opportunity.js';
import { mergeStates } from '../scripts/merge-state.mjs';

test('fase 5 cadastra fontes novas candidatas com papel, cota e limites', () => {
  assert.ok(EXPANSION_SOURCES.length >= 12);
  const platforms = new Set(EXPANSION_SOURCES.map((s) => s.platform));
  for (const p of ['tiktok','shopee-videos','telegram-public','google-trends','pinterest','tiktok-creative-center']) {
    assert.ok(platforms.has(p), p);
  }
  for (const s of EXPANSION_SOURCES) {
    assert.equal(s.status, 'candidate');
    assert.ok(s.role && s.categories.length && s.needs.length);
    assert.equal(s.maxCandidatesPerDay, 1);
    assert.ok(s.limitations.length >= 2);
    assert.ok(expansionSourceScore(s).total <= 69, `${s.id} candidato não passa de 69`);
  }
});

test('promoção só por desempenho, intenção, fidelidade e resultado', () => {
  const source = expansionSourceById('tiktok:achadinhos_shopee101097');
  assert.equal(assessExpansionSourcePromotion(source, {
    observations: 2, faithfulCandidates: 2, fidelityFailures: 0, strongSignals: 2,
    purchaseIntentRate: .8,
  }).status, 'candidate');
  const probation = assessExpansionSourcePromotion(source, {
    observations: 4, faithfulCandidates: 3, fidelityFailures: 1, strongSignals: 1,
    purchaseIntentRate: .4, negativeRate: .05, highSaturationRate: .25,
  });
  assert.equal(probation.status, 'probation');
  assert.match(probation.missing.join(' '), /resultado próprio/);
  assert.equal(assessExpansionSourcePromotion(source, {
    observations: 10, faithfulCandidates: 7, fidelityFailures: 1, strongSignals: 3,
    purchaseIntentRate: .45, negativeRate: .02, highSaturationRate: .1,
    posts: 4, clicks: 80, orders: 4, approvedCommission: 40,
  }).status, 'trusted');
  assert.equal(assessExpansionSourcePromotion(source, {
    observations: 4, faithfulCandidates: 1, fidelityFailures: 3, strongSignals: 0,
  }).status, 'paused');
});

test('tendência e Telegram nunca validam produto sozinhos', () => {
  for (const platform of ['google-trends','pinterest','tiktok-creative-center']) {
    const a = assessExpansionSignal({
      platform, evidenceKind: 'trend-need', demonstrated: true,
      identificationEligible: true, plays: 10_000_000, comments: 50_000,
      purchaseIntentRate: .9,
    });
    assert.equal(a.tierCap, 'adjacent');
    assert.equal(a.exploration, true);
  }
  assert.equal(assessExpansionSignal({
    platform: 'telegram-public', evidenceKind: 'dissemination',
    demonstrated: true, identificationEligible: true, plays: 1_000_000,
  }).tierCap, 'adjacent');
});

test('TikTok/Shopee Vídeos: candidato teto recente, probation pode outlier', () => {
  const base = {
    platform: 'tiktok', evidenceKind: 'demonstrated-product',
    demonstrated: true, identificationEligible: true,
    plays: 500_000, comments: 2_000, purchaseIntentRate: .5,
    saturation: 'baixa', ageHours: 12, velocityPlaysPerHour: 20_000,
  };
  assert.equal(assessExpansionSignal({ ...base, sourceStatus: 'candidate' }).tierCap, 'recent');
  assert.equal(assessExpansionSignal({ ...base, sourceStatus: 'probation' }).tierCap, 'outlier');
  assert.equal(assessExpansionSignal({ ...base, sourceStatus: 'trusted', demonstrated: false }).tierCap, 'adjacent');
  assert.equal(assessExpansionSignal({
    ...base, platform: 'shopee-videos', sourceStatus: 'probation',
    saturation: 'alta', velocityPlaysPerHour: 100,
  }).tierCap, 'recent');
});

test('necessidades de tendência agrupam dor, não só nome de produto', () => {
  assert.ok(TREND_NEEDS.length >= 8);
  assert.equal(classifyTrendNeed('potes organizadores apartamento pequeno')?.id, 'casa-pequena-organizada');
  assert.equal(classifyTrendNeed('#materialescolar volta às aulas')?.id, 'volta-as-aulas');
  assert.equal(classifyTrendNeed('espuma limpa estofado removedor de manchas')?.id, 'limpeza-sem-esforco');
});

test('cota pequena: 1/plataforma/dia e 2 expansão/dia', () => {
  const candidate = { expansionPlatform: 'tiktok', expansionSourceId: 'tiktok:x' };
  assert.equal(expansionQuotaReason(candidate, [], '2026-12-21'), null);
  assert.match(expansionQuotaReason(candidate, [{ expansionPlatform: 'tiktok' }], '2026-12-21'), /1 candidato\/dia/);
  assert.match(expansionQuotaReason(candidate, [
    { expansionPlatform: 'telegram-public' }, { expansionPlatform: 'pinterest' },
  ], '2026-12-21'), /2 candidatos\/dia/);
  assert.match(expansionQuotaReason(
    { expansionPlatform: 'shopee-videos' },
    [{ discoverySource: 'shopee-videos' }],
    '2026-12-21',
  ), /shopee-videos/);
});

test('config e classificação aplicam teto da fase 5 sem inflar fonte nova', () => {
  const cfg = loadConfig({
    VALIDATED_PRODUCT: 'true',
    VALIDATED_PAYLOAD_JSON: JSON.stringify({
      source: 'tiktok',
      sourceId: 'tiktok:achadinhos_shopee101097',
      sourceStatus: 'candidate',
      evidenceKind: 'demonstrated-product',
      need: 'cozinha-compacta',
      plays: 500000,
      comments: 2000,
      form: true,
      mechanism: true,
      imageDescription: true,
      videoDemonstrated: true,
      commentSamples: ['quero o link', 'onde compro?', 'preciso disso', 'amei'],
    }),
  });
  assert.equal(cfg.validatedSource, 'tiktok');
  assert.equal(cfg.validatedExpansionSourceId, 'tiktok:achadinhos_shopee101097');
  assert.equal(classifyValidatedTier(cfg, new Date('2026-12-21T20:00:00Z')), 'recent');

  const trendCfg = loadConfig({
    VALIDATED_PRODUCT: 'true',
    VALIDATED_SOURCE: 'google-trends',
    VALIDATED_PLAYS: '10000000',
    VALIDATED_COMMENTS: '50000',
    VALIDATED_FORM: 'true',
    VALIDATED_MECHANISM: 'true',
    VALIDATED_IMAGE_DESCRIPTION: 'true',
    VIDEO_DEMONSTRATED: 'true',
  });
  assert.equal(classifyValidatedTier(trendCfg, new Date('2026-12-21T20:00:00Z')), 'adjacent');
});

test('limite diário e oportunidade tratam expansão como exploração', () => {
  const state = {
    posted: {
      a: { postedAt: '2026-12-21T15:00:00Z', expansionPlatform: 'telegram-public', discoveryLane: 'validated' },
      b: { postedAt: '2026-12-21T16:00:00Z', expansionPlatform: 'pinterest', discoveryLane: 'occasion' },
    },
    queue: [],
  };
  const offer = {
    itemId: 'x', title: 'Descascador elétrico automático', category: 'cozinha',
    keyword: 'descascador', validated: true, validatedTier: 'recent',
    expansionPlatform: 'tiktok', expansionSourceId: 'tiktok:x',
  };
  assert.match(validatedLimitReason(offer, state, [], new Date('2026-12-21T20:00:00Z')), /cota expansão/);

  const opp = assessOpportunity({
    ...offer,
    price: 49.9, originalPrice: 99.9, discountPct: 50, rating: 4.9, sold: 5000,
    commission: 8, commissionRate: 16, imageUrl: 'https://example.invalid/x.jpg',
    score: 85, discoveryLane: 'validated', discoverySource: 'tiktok',
    expansionSourceStatus: 'candidate', radarSourceScore: 69, radarSourceRole: 'demonstradora',
    scoreComponents: { desire: 30, proof: 22, commercial: 20, freshnessRisk: 14, learning: 0, total: 86 },
  }, { now: new Date('2026-12-21T20:00:00Z') });
  assert.equal(opp.exploration.mode, 'explorar');
  assert.notEqual(opp.classification, 'A');
});

test('merge preserva desempenho de fontes da fase 5', () => {
  const merged = mergeStates(
    { posted: {}, queue: [], expansionSourcePerformance: { 'tiktok:x': { observations: 5, updatedAt: '2026-12-21T20:00:00Z' } } },
    { posted: {}, queue: [], expansionSourcePerformance: { 'tiktok:x': { observations: 2, updatedAt: '2026-12-21T21:00:00Z' }, 'pinterest:y': { observations: 1 } } },
  );
  assert.equal(merged.expansionSourcePerformance['tiktok:x'].observations, 5);
  assert.equal(merged.expansionSourcePerformance['pinterest:y'].observations, 1);
});
