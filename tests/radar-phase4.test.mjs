import test from 'node:test'; import assert from 'node:assert/strict';
import { emptyState, markPosted } from '../dist/state.js';
import { clicksFromCsv, conversionsFromCsv, importClicks, importConversions, resultCalibrationForOffer } from '../dist/results.js';
import { ShopeeClient } from '../dist/shopee.js';
import { importResults } from '../dist/import-results.js';
import { mergeStates } from '../scripts/merge-state.mjs';
import { makeOffer, makeTempDir } from './helpers.mjs';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

const NOW = '2026-12-21T20:00:00.000Z';
function postedState() {
  const state = emptyState();
  for (let i = 0; i < 3; i++) {
    markPosted(state, makeOffer({
      itemId: String(100 + i), title: 'Descascador elétrico automático de legumes',
      category: 'cozinha', keyword: 'descascador', referenceProfile: '@achadinhos_imperr',
      discoverySource: 'reference-profile', discoveryLane: 'validated',
    }), `2026-12-2${i}T12:00:00.000Z`);
  }
  return state;
}
const conversion = (status = 'COMPLETED', commission = 6) => ({
  conversionId: 'conv-1', purchaseTime: '2026-12-21T15:00:00.000Z',
  clickTime: '2026-12-21T14:00:00.000Z', utmContent: 'zappa,telegram,descascador,achadinhos_imperr',
  orders: [{ orderId: 'order-1', orderStatus: status, items: [{
    itemId: '100', itemName: 'Descascador elétrico automático', shopName: 'Loja X',
    itemPrice: 49.9, qty: 1, itemTotalCommission: commission, attributionType: 'direct',
  }] }],
});

test('conversionReport: atribuição direta, hash sem ID bruto e status atualiza sem duplicar', () => {
  const state = postedState();
  const first = importConversions(state, [conversion('PENDING')], 'shopee-api-conversion', NOW);
  assert.equal(first.direct, 1);
  assert.equal(Object.keys(state.conversionResults).length, 1);
  assert.ok(!JSON.stringify(state.conversionResults).includes('order-1'));
  assert.equal(state.resultAggregates.mechanism.descascador.pendingOrders, 1);
  const second = importConversions(state, [conversion('CANCELLED', 0)], 'shopee-api-conversion', NOW);
  assert.equal(second.updated, 1);
  assert.equal(Object.keys(state.conversionResults).length, 1);
  assert.equal(state.resultAggregates.mechanism.descascador.cancelledOrders, 1);
  assert.equal(state.resultAggregates.mechanism.descascador.approvedCommission, 0);
  assert.equal(Object.values(state.conversionResults)[0].estimatedCommission, 0);
});

test('compra indireta só credita fonte/canal com Sub ID explícito; sem cadeia é agregado', () => {
  const state = postedState();
  const indirect = conversion(); indirect.conversionId = 'conv-2';
  indirect.orders[0].orderId = 'order-2'; indirect.orders[0].items[0].itemId = '999';
  indirect.orders[0].items[0].itemName = 'Caneca termossensível muda de cor';
  const summary = importConversions(state, [indirect], 'shopee-api-conversion', NOW);
  assert.equal(summary.subidChain, 1);
  assert.equal(state.resultAggregates.source.achadinhos_imperr.orders, 1);
  assert.equal(state.resultAggregates.channel.telegram.orders, 1);

  const orphan = conversion(); orphan.conversionId = 'conv-3'; orphan.utmContent = '';
  orphan.orders[0].orderId = 'order-3'; orphan.orders[0].items[0].itemId = '888';
  const orphanSummary = importConversions(state, [orphan], 'shopee-api-conversion', NOW);
  assert.equal(orphanSummary.aggregateOnly, 1);
  assert.equal(state.resultAggregates.mechanism.descascador.orders, 1);
});

test('CSV oficial PT de vendas e cliques com delimitador, moeda e Sub IDs', () => {
  const sales = 'ID do Pedido;Status do Pedido;Data da Compra;ID do Produto;Nome do Produto;Quantidade;Comissão Total;Sub_id1;Sub_id2;Sub_id3;Sub_id4\n' +
    'P1;Concluído;21/12/2026 15:00;100;Descascador elétrico;1;R$ 6,50;zappa;telegram;descascador;achadinhos_imperr';
  const parsedSales = conversionsFromCsv(sales);
  assert.equal(parsedSales[0].orders[0].items[0].itemTotalCommission, 6.5);
  assert.deepEqual(parsedSales[0].subIds, ['zappa', 'telegram', 'descascador', 'achadinhos_imperr']);

  const clicks = 'ID do Clique,Data do Clique,ID do Produto,Nome do Produto,Cliques,Sub_id1,Sub_id2,Sub_id3,Sub_id4\n' +
    'C1,21/12/2026 14:00,100,Descascador elétrico,40,zappa,telegram,descascador,achadinhos_imperr';
  const parsedClicks = clicksFromCsv(clicks);
  assert.equal(parsedClicks[0].clicks, 40);
  const state = postedState();
  importClicks(state, parsedClicks, 'shopee-csv-clicks', NOW);
  importConversions(state, parsedSales, 'shopee-csv-sales', NOW);
  assert.equal(state.resultAggregates.mechanism.descascador.clicks, 40);
  assert.equal(state.resultAggregates.mechanism.descascador.completedOrders, 1);
  assert.ok(state.resultAggregates.mechanism.descascador.calibration > 0);
  assert.ok(resultCalibrationForOffer(state, { mechanism: 'descascador', category: 'cozinha', source: '@achadinhos_imperr' }).total <= 5);
});

test('migração 2026-12-31: cadeia ÚNICA fabio|canal|produto|cliquepremiado é lida — indireta credita canal e a fonte resolve pelo registro produto→fonte', () => {
  const state = postedState();
  const fabioConv = {
    conversionId: 'conv-fabio-1', purchaseTime: '2026-12-21T15:00:00.000Z',
    clickTime: '2026-12-21T14:00:00.000Z',
    subIds: ['fabio', 'instagram', 'descascador', 'cliquepremiado'],
    orders: [{ orderId: 'order-f1', orderStatus: 'COMPLETED', items: [{
      itemId: '999', itemName: 'Caneca termossensível muda de cor', shopName: 'Loja Y',
      itemPrice: 30, qty: 1, itemTotalCommission: 3,
    }] }],
  };
  const summary = importConversions(state, [fabioConv], 'shopee-csv-commission', NOW);
  assert.equal(summary.subidChain, 1);
  const rec = Object.values(state.conversionResults)[0];
  assert.equal(rec.attribution, 'subid-chain');
  assert.equal(rec.channel, 'instagram');
  assert.equal(rec.mechanism, 'descascador');
  // Fonte NÃO está na cadeia nova: veio do snapshot de posted do produto.
  assert.equal(rec.sourceProfile, 'achadinhos_imperr');
  assert.equal(state.resultAggregates.channel.instagram.orders, 1);
  assert.equal(state.resultAggregates.source.achadinhos_imperr.orders, 1);
});

test('migração 2026-12-31: clique com a cadeia ÚNICA atribui canal e fonte pelo registro; marcador cliquepremiado não vaza', () => {
  const state = postedState();
  importClicks(state, [{
    clickId: 'ck-fabio-1', clickTime: '2026-12-21T14:00:00.000Z', itemId: '888',
    itemName: 'Outro produto qualquer', clicks: 5,
    subIds: ['fabio', 'telegram', 'descascador', 'cliquepremiado'],
  }], 'shopee-csv-clicks', NOW);
  const rec = Object.values(state.clickResults)[0];
  assert.equal(rec.attribution, 'subid-chain');
  assert.equal(rec.channel, 'telegram');
  assert.equal(rec.mechanism, 'descascador');
  assert.equal(rec.sourceProfile, 'achadinhos_imperr');
  assert.equal(state.resultAggregates.source.achadinhos_imperr.clicks, 5);
  assert.equal(state.resultAggregates.mechanism.cliquepremiado, undefined);
});

test('migração 2026-12-31: produto→fonte ambíguo no registro NÃO inventa fonte', () => {
  const state = emptyState();
  markPosted(state, makeOffer({
    itemId: '100', title: 'Descascador elétrico automático de legumes',
    category: 'cozinha', keyword: 'descascador', referenceProfile: '@perfil_a',
  }), '2026-12-20T12:00:00.000Z');
  markPosted(state, makeOffer({
    itemId: '101', title: 'Descascador elétrico automático de legumes',
    category: 'cozinha', keyword: 'descascador', referenceProfile: '@perfil_b',
  }), '2026-12-21T12:00:00.000Z');
  const fabioConv = {
    conversionId: 'conv-fabio-2', purchaseTime: '2026-12-21T15:00:00.000Z',
    clickTime: '2026-12-21T14:00:00.000Z',
    subIds: ['fabio', 'instagram', 'descascador', 'cliquepremiado'],
    orders: [{ orderId: 'order-f2', orderStatus: 'COMPLETED', items: [{
      itemId: '999', itemName: 'Caneca termossensível muda de cor',
      itemPrice: 30, qty: 1, itemTotalCommission: 3,
    }] }],
  };
  importConversions(state, [fabioConv], 'shopee-csv-commission', NOW);
  const rec = Object.values(state.conversionResults)[0];
  assert.equal(rec.attribution, 'subid-chain');
  assert.equal(rec.sourceProfile, undefined);
});

test('calibração exige amostra mínima', () => {
  const state = emptyState();
  markPosted(state, makeOffer({ itemId: '100', title: 'Descascador elétrico automático' }), '2026-12-21T12:00:00.000Z');
  importConversions(state, [conversion()], 'shopee-api-conversion', NOW);
  assert.equal(state.resultAggregates.mechanism.descascador.calibration, 0);
});

test('ShopeeClient conversionReport pagina por scrollId e validatedReport traz comissão final', async () => {
  const cfg = { shopeeAppId: 'app', shopeeAppSecret: 'secret', shopeeGraphqlUrl: 'https://example.invalid/graphql' };
  const client = new ShopeeClient(cfg);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body); calls.push(body);
    const validated = body.query.includes('validatedReport');
    const secondPage = Boolean(body.variables.scrollId);
    const nodes = validated
      ? [{ conversionId: 'v1', netCommission: 5.5, orders: [{ orderId: 'o1', orderStatus: 'COMPLETED', items: [{ itemId: '100', itemTotalCommission: 6, refundAmount: 0.5 }] }] }]
      : [{ conversionId: secondPage ? 'c2' : 'c1', orders: [] }];
    return new Response(JSON.stringify({ data: {
      [validated ? 'validatedReport' : 'conversionReport']: {
        nodes, pageInfo: { hasNextPage: !validated && !secondPage, scrollId: 'next' },
      },
    } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const conversions = await client.fetchConversionReport(new Date('2026-10-01T00:00:00Z'), new Date('2026-12-21T00:00:00Z'), 'COMPLETED');
    assert.equal(conversions.length, 2);
    assert.equal(calls[1].variables.scrollId, 'next');
    assert.match(calls[0].query, /Int64/);
    assert.match(calls[0].query, /DisplayOrderStatus/);
    assert.equal(typeof calls[0].variables.purchaseTimeStart, 'string');
    const validated = await client.fetchValidatedReport(123);
    assert.equal(validated[0].netCommission, 5.5);
    assert.equal(validated[0].validationId, '123');
  } finally { globalThis.fetch = originalFetch; }
});

test('importador CLI/API salva estado e merge preserva resultado', async () => {
  const dir = makeTempDir(); const statePath = join(dir, 'state.json');
  const summaries = await importResults({
    api: true, days: 90, statePath, now: new Date(NOW),
    client: {
      fetchConversionReport: async () => [conversion()],
      fetchValidatedReport: async () => [],
    },
    log: () => {},
  });
  assert.equal(summaries[0].rows, 1);
  const saved = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(Object.keys(saved.conversionResults).length, 1);
  const merged = mergeStates(saved, emptyState());
  assert.equal(Object.keys(merged.conversionResults).length, 1);
  assert.ok(merged.resultAggregates.mechanism.descascador);
});

test('workflow de importação respeita limite de inputs e agenda diária', () => {
  const workflow = readFileSync(new URL('../.github/workflows/import-results.yml', import.meta.url), 'utf8');
  const inputs = workflow.split('workflow_dispatch:')[1].split('permissions:')[0];
  assert.ok((inputs.match(/^\s{6}[a-z_]+:/gm) ?? []).length <= 25);
  assert.match(workflow, /40 11 \* \* \*/);
  assert.match(workflow, /conversionReport|import-results\.js --api/);
});


test('escala monetária API BR e comissão aprovada só validada', () => {
  const state = postedState();
  const raw = conversion('COMPLETED', 1291395);
  raw.orders[0].items[0].itemPrice = 12299;
  importConversions(state, [raw], 'shopee-api-conversion', NOW);
  const rec = Object.values(state.conversionResults)[0];
  assert.equal(rec.itemPrice, 122.99);
  assert.equal(rec.estimatedCommission, 12.91);
  assert.equal(rec.approvedCommission, undefined);
});
