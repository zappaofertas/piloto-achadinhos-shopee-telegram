import test from 'node:test'; import assert from 'node:assert/strict';
import { emptyState } from '../dist/state.js';
import { clicksFromCsv, importClicks, parseSubIds } from '../dist/results.js';

const NOW = '2026-12-30T17:15:00.000Z';

// Formato REAL do Relatório de Cliques do Portal do Afiliado (export 2026-12-30):
// cabeçalhos em PT no plural, Sub_id '----' quando não há Sub ID e a coluna
// Referenciador NÃO é canal atribuível (não pode virar subid-chain).
const PORTAL_CSV = [
  'ID dos Cliques,Tempo dos Cliques,Região dos Cliques,Sub_id,Referenciador',
  '975564b17650abd6ca383783f7cb7c4c,2026-12-26 11:34:02,Brazil,----,Others',
  '8f20f48e97a867d8cf1b42aaa281f352,2026-12-26 11:33:51,Brazil,----,Websites',
  '50a9ee51fd8482c3194c7880541e25d4,2026-12-23 20:59:29,Brazil,,Telegram',
  'aa11bb22cc33dd44ee55ff66aa77bb88,2026-12-23 10:00:00,Brazil,zappa|telegram|descascador|achadinhos_imperr,Telegram',
].join('\n');

test('parseSubIds trata ---- e vazio como Sub ID ausente', () => {
  assert.deepEqual(parseSubIds('----'), []);
  assert.deepEqual(parseSubIds(''), []);
  assert.deepEqual(parseSubIds(['----', '']), []);
  assert.deepEqual(parseSubIds(['----', 'zappa']), ['zappa']);
  assert.deepEqual(parseSubIds('zappa|telegram|descascador|achadinhos_imperr'),
    ['zappa', 'telegram', 'descascador', 'achadinhos_imperr']);
});

test('clicksFromCsv reconhece os cabeçalhos reais do portal (ID/Tempo dos Cliques)', () => {
  const parsed = clicksFromCsv(PORTAL_CSV);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].clickId, '975564b17650abd6ca383783f7cb7c4c');
  assert.equal(parsed[0].clickTime, '2026-12-26 11:34:02');
  assert.deepEqual(parsed[0].subIds, []);
  assert.deepEqual(parsed[2].subIds, []);
  // Referenciador não é mapeado como canal: sem Sub ID não há atribuição.
  assert.equal(parsed[0].channel, undefined);
  assert.equal(parsed[2].channel, undefined);
  assert.deepEqual(parsed[3].subIds, ['zappa', 'telegram', 'descascador', 'achadinhos_imperr']);
});

test('importação do CSV do portal: sem Sub ID entra aggregate-only, com cadeia entra subid-chain', () => {
  const state = emptyState();
  const parsed = clicksFromCsv(PORTAL_CSV);
  const summary = importClicks(state, parsed, 'shopee-csv-clicks', NOW);
  assert.equal(summary.rows, 4);
  assert.equal(summary.inserted, 4);
  assert.equal(summary.skipped, 0);
  assert.equal(summary.direct, 0);
  assert.equal(summary.aggregateOnly, 3);
  assert.equal(summary.subidChain, 1);
  assert.equal(Object.keys(state.clickResults).length, 4);
  // Agregado por mecanismo só recebe o clique atribuído pela cadeia.
  assert.equal(state.resultAggregates.mechanism.descascador.clicks, 1);
  // Sem amostra mínima em nenhuma dimensão, calibração continua 0.
  for (const kind of ['mechanism', 'category', 'source', 'channel']) {
    for (const agg of Object.values(state.resultAggregates[kind])) {
      assert.equal(agg.calibration, 0, `${kind}:${agg.key}`);
    }
  }
  // Reimportar o mesmo arquivo não duplica: vira atualização pelo clickId.
  const again = importClicks(state, clicksFromCsv(PORTAL_CSV), 'shopee-csv-clicks', NOW);
  assert.equal(again.inserted, 0);
  assert.equal(again.updated, 4);
  assert.equal(Object.keys(state.clickResults).length, 4);
});
