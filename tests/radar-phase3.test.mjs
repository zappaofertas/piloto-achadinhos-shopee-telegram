import test from 'node:test'; import assert from 'node:assert/strict';
import { assessOpportunity, explorationQuotaReason } from '../dist/opportunity.js';
import { compareQueue, enqueue } from '../dist/queue.js';
import { makeOffer } from './helpers.mjs';

const NOW = new Date('2026-12-21T20:00:00Z');
const base = (o = {}) => makeOffer({
  title: 'Descascador elétrico automático de legumes usb', price: 49.9, originalPrice: 99.9,
  discountPct: 50, rating: 4.9, sold: 3000, commission: 5, commissionRate: 10,
  firstSeenAt: NOW.toISOString(), lastCheckedAt: NOW.toISOString(),
  scoreComponents: { desire: 28, proof: 21, commercial: 19, freshnessRisk: 15, learning: 0, total: 83 },
  score: 83, discoveryLane: 'core', radarSourceScore: undefined, listingComparison: undefined, ...o,
});

test('dimensões somam 30/25/25/20 e classe tem justificativa e confiança', () => {
  const opp = assessOpportunity(base(), { now: NOW, mechanismPosts: 0 });
  assert.ok(opp.dimensions.demand <= 30 && opp.dimensions.discovery <= 25);
  assert.ok(opp.dimensions.commercial <= 25 && opp.dimensions.editorial <= 20);
  assert.equal(opp.total, Math.round((opp.dimensions.demand + opp.dimensions.discovery +
    opp.dimensions.commercial + opp.dimensions.editorial) * 10) / 10);
  assert.ok(['A','B','C','D','E'].includes(opp.classification));
  assert.ok(opp.justification.length >= 4);
  assert.ok(opp.missingEvidence.includes('disseminação/saturação de mercado'));
  // Core forte sem evidência externa não vira A.
  assert.notEqual(opp.classification, 'A');
});

test('outlier fiel acelerando com intenção e anúncio superior é A carona/oferta superior', () => {
  const opp = assessOpportunity(base({
    validated: true, validatedTier: 'outlier', discoveryLane: 'validated',
    validatedPlays: 300000, validatedComments: 3000, validatedAgeHours: 20,
    validatedPlaysPerHour: 15000, validatedImpulseRatio: 2.2, validatedMomentumScore: 95,
    radarSourceScore: 92, radarSourceRole: 'descobridora', radarPurchaseIntentRate: 0.45,
    radarDissemination: { productKey: 'x', firstObservedAt: NOW.toISOString(), firstSource: 'a',
      observations: 2, independentSources: 2, spanHours: 10, ageHours: 20,
      playsPerHour: 15000, commentsPerHour: 150, impulseRatio: 2.2,
      saturation: 'baixa', saturationScore: 20, confidence: 'alta',
      commentIntent: { sample: 20, counts: {}, purchaseIntent: 9, purchaseIntentRate: 0.45, negativeRate: 0, score: 58 } },
    identification: { level: 'confirmado', score: 100, eligibleForValidatedPriority: true,
      checks: {}, matchedFeatures: ['a','b'], missingFeatures: [], conflictingFeatures: [], reasons: [] },
    listingComparison: { score: 82, rank: 1, candidatesConsidered: 3, finalPrice: 49.9,
      finalPriceKnown: true, dataCompleteness: 83, components: {}, missingFields: ['frete'], reasons: [] },
  }), { now: NOW, mechanismPosts: 0 });
  assert.equal(opp.classification, 'A');
  assert.equal(opp.type, 'oferta-superior');
  assert.ok(opp.types.includes('carona-competitiva'));
  assert.ok(opp.types.includes('aceleracao'));
  assert.equal(opp.confidence, 'alta');
  assert.equal(opp.approvals.distribution.telegram.status, 'aprovado');
  assert.equal(opp.exploration.mode, 'confirmar');
});

test('tipos antecipada, aceleração, carona, oferta superior e madura', () => {
  const early = assessOpportunity(base({
    validated: true, validatedTier: 'recent', discoveryLane: 'validated',
    validatedAgeHours: 8, validatedPlaysPerHour: 800, radarSourceRole: 'descobridora',
    radarDissemination: { productKey: 'x', firstObservedAt: NOW.toISOString(), firstSource: 'a',
      observations: 1, independentSources: 1, spanHours: 0, ageHours: 8, playsPerHour: 800,
      commentsPerHour: 10, saturation: 'baixa', saturationScore: 10, confidence: 'baixa',
      commentIntent: { sample: 0, counts: {}, purchaseIntent: 0, purchaseIntentRate: 0, negativeRate: 0, score: 0 } },
  }), { now: NOW });
  assert.ok(early.types.includes('antecipada'));
  assert.ok(early.types.includes('carona-competitiva'));
  assert.equal(early.exploration.mode, 'confirmar'); // carona fiel confirma

  const mature = assessOpportunity(base(), { now: NOW, mechanismPosts: 0 });
  assert.equal(mature.type, 'madura');

  const accelerating = assessOpportunity(base({
    validated: true, validatedTier: 'recent', discoveryLane: 'validated',
    validatedAgeHours: 30, validatedPlaysPerHour: 3000, validatedImpulseRatio: 1.8,
  }), { now: NOW });
  assert.ok(accelerating.types.includes('aceleracao'));
});

test('aprovações separadas: Telegram pode monitorar e Reel aprovar, ou o inverso', () => {
  const chapinha = assessOpportunity(base({
    title: 'Mini chapinha sem fio recarregável USB visor digital cabelo',
    sold: 152, rating: 4.6, commission: 2.2,
    scoreComponents: { desire: 31, proof: 14, commercial: 13, freshnessRisk: 15, learning: 0, total: 73 },
  }), { now: NOW, mechanismPosts: 0 });
  assert.equal(chapinha.approvals.distribution.reel.status, 'aprovado');
  assert.equal(chapinha.approvals.distribution.telegram.status, 'monitorar');

  const camaPet = assessOpportunity(base({
    title: 'Cama pet suspensa ortopédica impermeável cachorro grande',
    price: 149.99, sold: 208, commission: 9,
    scoreComponents: { desire: 22, proof: 18, commercial: 20, freshnessRisk: 15, learning: 0, total: 75 },
  }), { now: NOW, mechanismPosts: 0 });
  assert.equal(camaPet.approvals.commercial.status, 'aprovado');
  assert.equal(camaPet.approvals.distribution.reel.status, 'rejeitado');
});

test('fraco é D e commodity é E eliminada', () => {
  const weak = assessOpportunity(base({
    title: 'Envelope dinheiro natalino presente', sold: 759, rating: 5, commission: 3,
    discoveryLane: 'occasion',
    scoreComponents: { desire: 13, proof: 21, commercial: 17, freshnessRisk: 15, learning: 0, total: 66 },
  }), { now: NOW, mechanismPosts: 0 });
  assert.equal(weak.classification, 'D');
  assert.equal(weak.exploration.mode, 'explorar');

  const commodity = assessOpportunity(base({ title: 'Saco de lixo reforçado 100 litros' }), { now: NOW });
  assert.equal(commodity.classification, 'E');
  assert.equal(commodity.approvals.distribution.telegram.status, 'rejeitado');
});

test('exploração 75/25 segura só exploração fraca e abre com fila curta', () => {
  const candidate = base({ discoveryLane: 'occasion', title: 'Envelope dinheiro natalino presente',
    scoreComponents: { desire: 13, proof: 21, commercial: 17, freshnessRisk: 15, learning: 0, total: 66 } });
  candidate.opportunity = assessOpportunity(candidate, { now: NOW });
  const window = Array.from({ length: 12 }, () => ({
    opportunity: { ...candidate.opportunity },
  }));
  assert.match(explorationQuotaReason(candidate, window, { postableQueue: 10 }), /exploração 75\/25/);
  assert.equal(explorationQuotaReason(candidate, window, { postableQueue: 2 }), null);
  assert.equal(explorationQuotaReason(candidate, window.slice(0, 4), { postableQueue: 10 }), null);
  const confirm = base(); confirm.opportunity = assessOpportunity(confirm, { now: NOW });
  assert.equal(explorationQuotaReason(confirm, window, { postableQueue: 10 }), null);
});

test('fila ordena por classe de oportunidade antes do score bruto, validado segue furando', () => {
  const cHighScore = base({ itemId: '1', title: 'Produto core um', score: 90 });
  cHighScore.opportunity = { classification: 'C', total: 60 };
  const bLowerScore = base({ itemId: '2', title: 'Produto core dois', score: 70 });
  bLowerScore.opportunity = { classification: 'B', total: 65 };
  assert.ok(compareQueue(bLowerScore, cHighScore) < 0);
  const queue = enqueue([], [cHighScore, bLowerScore]);
  assert.equal(queue[0].itemId, '2');

  const validated = base({ itemId: '3', title: 'Produto validado', validated: true,
    validatedTier: 'recent', validatedMomentumScore: 50, score: 55 });
  validated.opportunity = { classification: 'C', total: 55 };
  assert.ok(compareQueue(validated, bLowerScore) < 0);
});

test('classe E não elimina carona fiel validada (kit gel 22/12)', async () => {
  const { opportunityEliminates } = await import('../dist/run.js');
  const faithful = base({ validated: true, validatedTier: 'outlier',
    identification: { level: 'confirmado', score: 90, eligibleForValidatedPriority: true,
      checks: {}, matchedFeatures: ['gel','moldes'], missingFeatures: [], conflictingFeatures: [], reasons: [] },
    opportunity: { classification: 'E' } });
  assert.equal(opportunityEliminates(faithful), false);
  assert.equal(opportunityEliminates(base({ opportunity: { classification: 'E' } })), true);
  assert.equal(opportunityEliminates(base({ validated: true, validatedTier: 'adjacent',
    opportunity: { classification: 'E' } })), true);
  assert.equal(opportunityEliminates(base({ sourceDetail: 'manual',
    opportunity: { classification: 'E' } })), false);
  assert.equal(opportunityEliminates(base({ opportunity: { classification: 'C' } })), false);
});


test('trava 22/12: classe C comum fora da lane core, B e validado passam, exceção dos 3 aprovados', async () => {
  const { coreClassGateReason } = await import('../dist/run.js');
  const base = (over={}) => ({ itemId:'999', title:'x', price:50, discoveryLane:'core', ...over });
  assert.match(coreClassGateReason(base({ opportunity:{classification:'C'} })), /classe C fora/);
  assert.match(coreClassGateReason(base({ opportunity:{classification:'D'} })), /classe D fora/);
  assert.equal(coreClassGateReason(base({ opportunity:{classification:'B'} })), null);
  assert.equal(coreClassGateReason(base({ opportunity:{classification:'A'} })), null);
  assert.equal(coreClassGateReason(base({ validated:true, opportunity:{classification:'C'} })), null);
  // Auditoria 2026-12-30: a isenção da lane 'occasion' era a porta dos
  // fundos (árvore de Natal classe C postou em 29/12). Classe B+ vale
  // para core E occasion; só validado/manual/grandfathered escapam.
  assert.match(coreClassGateReason(base({ discoveryLane:'occasion', opportunity:{classification:'C'} })), /classe C fora/);
  assert.equal(coreClassGateReason(base({ discoveryLane:'occasion', opportunity:{classification:'B'} })), null);
  for (const id of ['22493620066','23095162038','22594222138'])
    assert.equal(coreClassGateReason(base({ itemId:id, opportunity:{classification:'C'} })), null);
});
