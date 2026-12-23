import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DISCOVERY_FEEDS, MAX_KEYWORD_ATTEMPTS, TARGET_POSTABLE_QUEUE, buildDiscoverySequence, runCycle } from '../dist/run.js';
import { mergeStates } from '../scripts/merge-state.mjs';
import { mechanismOf } from '../dist/dedup.js';
import { differentialOf, marginalQualityReason } from '../dist/scoring.js';
import { MockShopeeClient, makeMockSender, makeOffer, makeTempDir, setupPaths, spDate, testConfig } from './helpers.mjs';

test('gargalo suprimento: feeds amplos + meta fila forte sem baixar pisos', async () => {
  assert.equal(TARGET_POSTABLE_QUEUE, 10);
  assert.equal(MAX_KEYWORD_ATTEMPTS, 36);
  assert.deepEqual(DISCOVERY_FEEDS.map(f => [f.listType, f.sortType]), [[2,2],[0,2],[2,1],[0,1],[1,5]]);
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
  // fila real de 2026-12-21: feed não pode virar mecanismo do produto
  assert.equal(mechanismOf({ title:'Bolsa De Praia Verão Com Compartimento Térmico Embutido', keyword:'feed top performance relevancia' }), 'bolsa-praia-termica');
  assert.equal(mechanismOf({ title:'Mosquiteiro Portátil Dobrável Retrátil para Cama', keyword:'rede camping dobravel' }), 'mosquiteiro-dobravel');
  assert.equal(mechanismOf({ title:'Kit stop mofo Mata Mofo Bolor Fungo', keyword:'feed top performance vendidos' }), 'anti-mofo');
  assert.equal(mechanismOf({ title:'Roçadeira Aparador Cortador De Grama Elétrico Recarregável', keyword:'feed recomendados vendidos' }), 'rocadeira-eletrica');
  assert.ok(!mechanismOf({ title:'Produto Novo Diferente XYZ', keyword:'feed top performance vendidos' }).startsWith('feed'));
  // referências 21/12 + colisão falsa fone/telefone
  assert.equal(mechanismOf({ title:'Pato Pelúcia Som Cachorro Mordedor' }), 'pato-pelucia-pet');
  assert.equal(mechanismOf({ title:'Almofada Giratória 360 Assento Carro Idoso' }), 'almofada-giratoria');
  assert.equal(mechanismOf({ title:'Capa Chuva Tênis Silicone Impermeável Cano Alto' }), 'capa-tenis-chuva');
  // Auditoria 2026-12-23: sem regra na taxonomia = 'outros' (com teto
  // próprio), nunca slug derivado do título/categoria.
  assert.equal(mechanismOf({ title:'Bolsa Telefone Retrô' }), 'outros');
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

test('sequência de descoberta: feeds cedo/únicos + keywords por stride na lista inteira', () => {
  const keywords = JSON.parse(readFileSync(new URL('../data/keywords.json', import.meta.url), 'utf8'));
  const seq = buildDiscoverySequence(keywords, 100, 0);
  const feeds = seq.filter(k => k.startsWith('__feed__:'));
  assert.equal(feeds.length, DISCOVERY_FEEDS.length);
  assert.equal(new Set(feeds).size, feeds.length);
  assert.ok(seq.indexOf(feeds[feeds.length - 1]) < 30, 'todos os feeds cedo no ciclo');
  const first36 = seq.slice(0, MAX_KEYWORD_ATTEMPTS).filter(k => !k.startsWith('__feed__:'));
  assert.equal(new Set(first36).size, first36.length);
  // stride cobre a lista inteira, não uma fatia vizinha de mecanismos
  const idx = first36.map(k => keywords.indexOf(k));
  assert.ok(Math.max(...idx) - Math.min(...idx) > 150);
});

test('merge de estado não perde postado nem fila de nenhum lado', () => {
  const local = { posted: { a: { postedAt: '2026-12-21T19:05:00Z', title: 'A' } },
    queue: [{ itemId: 'q1' }, { itemId: 'a' }], postsToday: { date: '2026-12-21', count: 14 },
    nextPostAfter: '2026-12-21T19:23:00Z', lastRunAt: '2026-12-21T19:05:00Z', paused: false, failures: 0,
    priceHistory: {}, mechanismResults: {} };
  const remote = { posted: { b: { postedAt: '2026-12-21T18:58:00Z', title: 'B' } },
    queue: [{ itemId: 'q2' }], postsToday: { date: '2026-12-21', count: 13 },
    nextPostAfter: '2026-12-21T18:48:00Z', lastRunAt: '2026-12-21T18:58:00Z', paused: false, failures: 0,
    priceHistory: {}, mechanismResults: {} };
  const merged = mergeStates(local, remote);
  assert.deepEqual(Object.keys(merged.posted).sort(), ['a', 'b']);
  assert.deepEqual(merged.queue.map(o => o.itemId).sort(), ['q1', 'q2']);
  assert.equal(merged.postsToday.count, 14);
  assert.equal(merged.nextPostAfter, '2026-12-21T19:23:00Z');
});
