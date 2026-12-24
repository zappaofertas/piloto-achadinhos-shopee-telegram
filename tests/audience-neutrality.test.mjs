/**
 * NEUTRALIDADE DE PÚBLICO (Fábio, 2026-12-24): o filtro de público
 * masculino 25–54 do destrave de perfil (2026-12-23) foi REMOVIDO da
 * descoberta/seleção do robô por ordem expressa do Fábio ("Tire esse
 * filtro do robô também", 2026-12-24 09:54).
 *
 * A seleção pontua SÓ qualidade/desejo/fidelidade, para público amplo,
 * como era antes do destrave. Estes testes travam a regressão: ofertas
 * idênticas em tudo, diferindo apenas pelo público/nicho declarado no
 * título (feminino × masculino × neutro; unha × barba), recebem
 * exatamente o mesmo score, as mesmas categorias de diferencial e a
 * mesma decisão nos portões. Se algum dia entrar bônus/penalidade por
 * categoria "masculina" (ou feminina), esta suíte quebra.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  differentialOf,
  differentialReason,
  marginalQualityReason,
  passesScore,
  scoreBreakdown,
  scoreOffer,
} from '../dist/scoring.js';

const METRICS = {
  price: 49.9, originalPrice: 99.9, discountPct: 50,
  commission: 4.99, commissionRate: 10, sold: 1200, rating: 4.8,
};

function offerWithTitle(title) {
  return { title, ...METRICS };
}

test('público no título não muda score: feminino = masculino = neutro', () => {
  const base = 'Suporte giratorio automatico com sensor led recarregavel';
  const fem = offerWithTitle(`${base} feminino`);
  const masc = offerWithTitle(`${base} masculino`);
  const neutro = offerWithTitle(base);

  assert.equal(scoreOffer(fem), scoreOffer(masc));
  assert.equal(scoreOffer(fem), scoreOffer(neutro));
  assert.equal(passesScore(fem), passesScore(masc));

  const bf = scoreBreakdown(fem);
  const bm = scoreBreakdown(masc);
  assert.equal(bf.desire, bm.desire);
  assert.equal(bf.proof, bm.proof);
  assert.equal(bf.commercial, bm.commercial);
  assert.equal(bf.total, bm.total);

  assert.deepEqual(differentialOf(fem).categories, differentialOf(masc).categories);
  assert.equal(differentialReason(fem), differentialReason(masc));
  assert.equal(marginalQualityReason(fem), marginalQualityReason(masc));
});

test('nicho feminino e nicho masculino simétricos valem o mesmo (unha × barba)', () => {
  const unha = offerWithTitle('Kit eletrico automatico para unha com sensor led');
  const barba = offerWithTitle('Kit eletrico automatico para barba com sensor led');

  assert.deepEqual(differentialOf(unha).categories, differentialOf(barba).categories);
  assert.equal(scoreOffer(unha), scoreOffer(barba));
  assert.equal(differentialReason(unha), differentialReason(barba));
});

test('rodízio de descoberta mantém keywords de nicho feminino/família (público amplo)', () => {
  const keywords = JSON.parse(readFileSync(new URL('../data/keywords.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(keywords) && keywords.length >= 200, 'rodízio amplo preservado');
  for (const kw of ['depilador eletrico feminino', 'aspirador nasal bebe', 'espelho led maquiagem']) {
    assert.ok(keywords.includes(kw), `keyword de público amplo presente no rodízio: ${kw}`);
  }
});
