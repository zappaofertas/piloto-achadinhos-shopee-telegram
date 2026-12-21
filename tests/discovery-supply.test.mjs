import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DISCOVERY_FEEDS, MAX_KEYWORD_ATTEMPTS, TARGET_POSTABLE_QUEUE, runCycle } from '../dist/run.js';
import { mechanismOf } from '../dist/dedup.js';
import { differentialOf, marginalQualityReason } from '../dist/scoring.js';
import { MockShopeeClient, makeMockSender, makeOffer, makeTempDir, setupPaths, spDate, testConfig } from './helpers.mjs';

test('gargalo suprimento: feeds amplos + meta fila forte sem baixar pisos', async () => {
  assert.equal(TARGET_POSTABLE_QUEUE, 10);
  assert.equal(MAX_KEYWORD_ATTEMPTS, 36);
  assert.deepEqual(DISCOVERY_FEEDS.map(f => [f.listType, f.sortType]), [[2,2],[0,2],[1,2],[2,1]]);
  const keywords = JSON.parse(readFileSync(new URL('../data/keywords.json', import.meta.url), 'utf8'));
  assert.ok(keywords.length >= 200);
  assert.equal(new Set(keywords.map(k => k.toLowerCase())).size, keywords.length);
  for (const k of ['descascador abacaxi espiral','cortina pia antimofo','raquete mosquito dobravel','varal chao dobravel','pipoqueira eletrica ar','acendedor churrasqueira eletrico']) {
    assert.ok(keywords.includes(k), k);
  }
  const dir = makeTempDir(); const paths = setupPaths(dir, ['descascador abacaxi espiral']);
  const client = new MockShopeeClient({ search: [makeOffer({ itemId:'9001', title:'Descascador Abacaxi Espiral Inox Giratório Verão' })] });
  const result = await runCycle({ ...paths, now: spDate(2026,12,21,16), log: () => {}, cfg: testConfig(), client, sender: makeMockSender() });
  assert.equal(client.searchCalls[0].keyword, ''); // feed amplo primeiro
  assert.ok(result.queued >= 1);
});

test('taxonomia nova: título manda, keyword adjacente não rotula mecanismo', () => {
  assert.equal(mechanismOf({ title:'Descascador Abacaxi Espiral Inox', keyword:'organizador' }), 'descascador-abacaxi');
  assert.equal(mechanismOf({ title:'Cortina Pia Antimofo PVC', keyword:'luminaria led' }), 'cortina-pia');
  assert.equal(mechanismOf({ title:'Raquete Mosquito Dobrável UV', keyword:'ventilador' }), 'raquete-mosquito');
  assert.equal(mechanismOf({ title:'Câmera Wifi Giratória 360 Segurança', keyword:'led valvula pneu' }), 'camera-seguranca');
  assert.equal(mechanismOf({ title:'Pipoqueira Elétrica Ar Quente Sem Óleo', keyword:'air fryer' }), 'pipoqueira');
});

test('mecanismos demonstráveis novos têm diferencial independente', () => {
  for (const title of [
    'Descascador Abacaxi Espiral Inox Giratório Verão',
    'Cortina Pia Antimofo PVC Cozinha',
    'Raquete Mosquito Dobrável UV Recarregável',
    'Varal Chão Dobrável 3 Andares Apartamento',
    'Pipoqueira Elétrica Ar Quente Sem Óleo Cinema',
    'Acendedor Churrasqueira Elétrico Sem Álcool',
  ]) {
    const offer = { title, price:49.9, originalPrice:99.9, discountPct:50, rating:4.9, sold:1200, commission:5, commissionRate:10 };
    assert.ok(differentialOf(offer).categories.length >= 2, title);
    assert.equal(marginalQualityReason(offer), null, title);
  }
});
