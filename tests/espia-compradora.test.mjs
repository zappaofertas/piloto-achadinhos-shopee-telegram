import test from 'node:test'; import assert from 'node:assert/strict';
import { emptyState } from '../dist/state.js';
import {
  conversionsFromCsv, detectCsvKind, hashResultId, importConversions,
} from '../dist/results.js';
import { buildEspiaReading, classifyEspia, renderEspiaMarkdown } from '../dist/espia.js';

const NOW = '2026-12-30T19:15:00.000Z';

// Formato REAL do Relatório de Comissão (Affiliate Commission Report) do
// Portal do Afiliado — export de 2026-12-30, período 01/10–29/12/2026.
// A única linha é o pedido real da conta: Sub_id1..5 todos vazios e o
// canal declarado pela Shopee é Shopeevideo-Shopee (legado sem cadeia).
const COMMISSION_HEADER = 'ID do pedido,Status do Pedido,ID do pagamento,Horário do pedido,Tempo de Conclusão,Tempo dos Cliques,Nome da loja,ID da loja,Tipo da Loja,ID do item,Nome do Item,Modelo de ID,Tipo de Produto,ID da promoção,Categoria Global L1,Categoria Global L2,Categoria Global L3,Preço(R$),Qtd,Offer Type,Parceiro de campanha,Valor de Compra(R$),Valor do Reembolso(R$),Taxa de comissão Shopee do item,Comissão do Item da Shopee(R$),Taxa de comissão do vendedor do item,Comissão do Item da Marca(R$),Comissão total do item(R$),Comissão Shopee(R$),Comissão do vendedor(R$),Comissão total do pedido(R$),RM vinculada,ID de contrato da RM,Taxa do Fee de gestão da RM,Fee de Gestão da RM(R$),Taxa de contrato do afiliado,Comissão líquida do afiliado(R$),Status do item do afiliado,Notas do item,Tipo de atribuição,Status do Comprador,Sub_id1,Sub_id2,Sub_id3,Sub_id4,Sub_id5,Canal,Tipo de Conteúdo';
const COMMISSION_ROW = '2611111YAJ0NPM,Concluído,248068000177461,2026-11-11 00:46:40,2026-11-14 19:33:22,2026-11-09 03:05:58,MIA UTILIDADES STORE,972609319,Preferred(Non-CB),21699674605,"Desentupidor Bomba de Pressão com Manômetro 6BAR Reutilizável, Alta Potência Para Vaso, Pia, Ralo, Banheira",189173700763,Normal Product,,Casa e Decoração,Ferramentas e Melhorias para a Casa,"Bombas de Ar, Peças e Acessórios",122.99,1,XTRA Comm,,122.99,,1.50%,1.84485,9.00%,11.0691,12.91395,1.84485,11.0691,12.91395,,0,0.00%,0,100.00%,12.91395,Concluído,,Pedido na mesma loja,Existente,,,,,,Shopeevideo-Shopee,';
const COMMISSION_CSV = '﻿' + COMMISSION_HEADER + '\n' + COMMISSION_ROW + '\n'; // prefixo = BOM do export real

test('detectCsvKind reconhece o Relatório de Comissão (e não confunde com cliques)', () => {
  assert.equal(detectCsvKind(COMMISSION_CSV), 'commission');
  assert.equal(detectCsvKind('ID dos Cliques,Tempo dos Cliques,Região dos Cliques,Sub_id,Referenciador\nabc,2026-12-26 11:34:02,Brazil,----,Others'), 'clicks');
});

test('conversionsFromCsv reconhece os cabeçalhos reais do Relatório de Comissão', () => {
  const parsed = conversionsFromCsv(COMMISSION_CSV);
  assert.equal(parsed.length, 1);
  const conv = parsed[0];
  assert.equal(conv.purchaseTime, '2026-11-11 00:46:40');
  assert.equal(conv.clickTime, '2026-11-09 03:05:58');
  assert.equal(conv.channel, 'Shopeevideo-Shopee');
  assert.equal(conv.contentType, undefined);
  assert.equal(conv.netCommission, 12.91395);
  assert.equal(conv.totalCommission, 12.91395);
  assert.deepEqual(conv.subIds, []);
  const order = conv.orders[0];
  assert.equal(order.orderId, '2611111YAJ0NPM');
  assert.equal(order.orderStatus, 'Concluído');
  const item = order.items[0];
  assert.equal(item.itemId, '21699674605');
  assert.equal(item.itemPrice, 122.99);
  assert.equal(item.qty, 1);
  assert.equal(item.itemTotalCommission, 12.91395);
  assert.equal(item.attributionType, 'Pedido na mesma loja');
  assert.match(item.itemName, /Desentupidor Bomba de Pressão/);
});

test('importação do Relatório de Comissão: legado sem Sub ID entra aggregate-only, com canal e comissão líquida', () => {
  const state = emptyState();
  const summary = importConversions(state, conversionsFromCsv(COMMISSION_CSV), 'shopee-csv-commission', NOW);
  assert.equal(summary.rows, 1);
  assert.equal(summary.inserted, 1);
  assert.equal(summary.direct, 0);
  assert.equal(summary.subidChain, 0);
  assert.equal(summary.aggregateOnly, 1);
  const records = Object.values(state.conversionResults);
  assert.equal(records.length, 1);
  const rec = records[0];
  assert.equal(rec.attribution, 'aggregate-only');
  assert.equal(rec.status, 'COMPLETED');
  assert.equal(rec.channel, 'shopeevideo-shopee');
  assert.equal(rec.itemPrice, 122.99);
  assert.equal(rec.estimatedCommission, 12.91);
  assert.equal(rec.netCommission, 12.91);
  assert.equal(rec.orderHash, hashResultId('2611111YAJ0NPM'));
  // Horário do portal é local de São Paulo: 00:46:40 -03:00 = 03:46:40Z,
  // o mesmo instante que a API já tinha gravado para este pedido.
  assert.equal(rec.purchaseAt, '2026-11-11T03:46:40.000Z');
  assert.equal(rec.clickAt, '2026-11-09T06:05:58.000Z');
  // Espiã: sem Sub ID e sem origem = SEM ATRIBUIÇÃO (o canal Shopee é
  // descritivo e o "Pedido na mesma loja" é relação com a loja, não Zappa).
  assert.equal(classifyEspia(rec), 'sem-atribuicao');
  // Reimportar o mesmo relatório não duplica.
  const again = importConversions(state, conversionsFromCsv(COMMISSION_CSV), 'shopee-csv-commission', NOW);
  assert.equal(again.inserted, 0);
  assert.equal(again.updated, 1);
  assert.equal(Object.keys(state.conversionResults).length, 1);
});

test('deduplicação por pedido+item: CSV converge com o registro vindo da API (atualiza e enriquece, não duplica)', () => {
  const state = emptyState();
  // Registro como o conversionReport da API gravou em 21/12: comissão em
  // 1/100000 de real, preço em centavos, sem canal nem comissão líquida.
  const apiConv = {
    conversionId: 'api-conv-1',
    purchaseTime: '2026-11-11T03:46:40.000Z',
    clickTime: '2026-11-09T06:05:58.000Z',
    estimatedTotalCommission: 1291395,
    orders: [{
      orderId: '2611111YAJ0NPM', orderStatus: 'COMPLETED',
      items: [{
        itemId: '21699674605',
        itemName: 'Desentupidor Bomba de Pressão com Manômetro 6BAR Reutilizável, Alta Potência Para Vaso, Pia, Ralo, Banheira',
        itemPrice: 12299, qty: 1,
      }],
    }],
  };
  const first = importConversions(state, [apiConv], 'shopee-api-conversion', NOW);
  assert.equal(first.inserted, 1);
  const second = importConversions(state, conversionsFromCsv(COMMISSION_CSV), 'shopee-csv-commission', NOW);
  assert.equal(second.inserted, 0);
  assert.equal(second.updated, 1);
  const records = Object.values(state.conversionResults);
  assert.equal(records.length, 1);
  const rec = records[0];
  assert.equal(rec.channel, 'shopeevideo-shopee');
  assert.equal(rec.netCommission, 12.91);
  assert.equal(rec.conversionHash, hashResultId('api-conv-1'));
  assert.equal(rec.attribution, 'aggregate-only');
});

test('Espiã: classifica direta, indireta e sem atribuição e lista o produto indireto', () => {
  const state = emptyState();
  state.posted['555'] = {
    postedAt: '2026-12-28T12:00:00.000Z', price: 50,
    title: 'Descascador elétrico automático de legumes', category: 'casa',
    keyword: 'descascador', mechanism: 'descascador-eletrico', broadCategory: 'casa',
  };
  // DIRETA: comprou o item do post dentro da janela de atribuição.
  importConversions(state, [{
    purchaseTime: '2026-12-29T12:00:00.000Z', clickTime: '2026-12-29T11:00:00.000Z',
    orders: [{ orderId: 'ORD-DIRETA', orderStatus: 'COMPLETED', items: [{ itemId: '555', itemName: 'Descascador elétrico automático de legumes', itemPrice: 50, qty: 1, itemTotalCommission: 5 }] }],
  }], 'shopee-csv-commission', NOW);
  // INDIRETA: Sub ID prova a origem (post do descascador), comprou caneca.
  importConversions(state, [{
    purchaseTime: '2026-12-29T13:00:00.000Z', clickTime: '2026-12-29T12:30:00.000Z',
    subIds: ['zappa', 'telegram', 'descascador-eletrico', 'achadinhos_imperr'],
    orders: [{ orderId: 'ORD-INDIRETA', orderStatus: 'COMPLETED', items: [{ itemId: '999', itemName: 'Caneca termossensível muda de cor presente', itemPrice: 30, qty: 1, itemTotalCommission: 3 }] }],
  }], 'shopee-csv-commission', NOW);
  // SEM ATRIBUIÇÃO: a linha real do Relatório de Comissão.
  importConversions(state, conversionsFromCsv(COMMISSION_CSV), 'shopee-csv-commission', NOW);

  const reading = buildEspiaReading(state, NOW);
  assert.equal(reading.totals.orders, 3);
  assert.equal(reading.totals.completedOrders, 3);
  assert.equal(reading.totals.commission, 20.91);
  assert.equal(reading.byClass['direta'].orders, 1);
  assert.equal(reading.byClass['indireta'].orders, 1);
  assert.equal(reading.byClass['sem-atribuicao'].orders, 1);
  assert.equal(reading.indirectProducts.length, 1);
  assert.equal(reading.indirectProducts[0].itemId, '999');
  assert.equal(reading.indirectProducts[0].origin, 'telegram|descascador-eletrico|achadinhos_imperr');
  assert.equal(reading.unattributedProducts.length, 1);
  assert.equal(reading.unattributedProducts[0].itemId, '21699674605');
  const origem = reading.byOrigin.find((r) => r.origin === 'telegram|descascador-eletrico|achadinhos_imperr');
  assert.equal(origem.indirectOrders, 1);
  const md = renderEspiaMarkdown(reading);
  assert.match(md, /SEM ATRIBUIÇÃO/);
  assert.match(md, /Desentupidor/);
  assert.match(md, /Caneca termossensível/);
});
