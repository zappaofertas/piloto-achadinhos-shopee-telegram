/** Auditoria 2026-12-30 (reclamação do Fábio: "robô continua postando
 * produtos repetidos, sem emoção, desejo de compra e impulso").
 * 8 postagens entre 26/12 e 30/12: 2 barracas em 24 min, árvore de
 * Natal classe C postada 4 dias DEPOIS do Natal, mochila genérica
 * commodity e afiador classificado como tesoura. As 6 correções:
 * 1) portão de classe B+ vale para core E occasion;
 * 2) lane nunca nasce do título do produto;
 * 3) ocasião tem corte de data (Natal só até 25/12);
 * 4) família barraca unificada + teto de família para todo mecanismo;
 * 5) 'mochila' é commodity bloqueada;
 * 6) afiador é mecanismo próprio; tesoura exige contexto.
 * Nenhum piso foi baixado; nenhuma postagem foi apagada. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { coreClassGateReason, occasionDateGateReason, occasionKeywordsForDate, isAfterNatalCutoff } from '../dist/run.js';
import { discoveryLaneOf } from '../dist/queue.js';
import { mechanismOf, mechanismCapReason, queueCapReason } from '../dist/dedup.js';
import { isCommodityMechanism, isCommodityTitle } from '../dist/scoring.js';
import { emptyState } from '../dist/state.js';
import { makeOffer, spDate } from './helpers.mjs';

test('correção 1: classe C/D bloqueada também na lane occasion; B passa; validado/manual escapam', () => {
  const base = (over = {}) => ({ itemId: '999', title: 'x', price: 50, ...over });
  assert.match(coreClassGateReason(base({ discoveryLane: 'occasion', opportunity: { classification: 'C' } })), /classe C fora/);
  assert.match(coreClassGateReason(base({ discoveryLane: 'occasion', opportunity: { classification: 'D' } })), /classe D fora/);
  assert.equal(coreClassGateReason(base({ discoveryLane: 'occasion', opportunity: { classification: 'B' } })), null);
  assert.equal(coreClassGateReason(base({ discoveryLane: 'occasion', opportunity: { classification: 'A' } })), null);
  assert.equal(coreClassGateReason(base({ discoveryLane: 'occasion', validated: true, opportunity: { classification: 'C' } })), null);
  assert.equal(coreClassGateReason(base({ discoveryLane: 'occasion', sourceDetail: 'manual', opportunity: { classification: 'C' } })), null);
  // Caso real: árvore de Natal classe C (msg 253, 29/12) — com a lane
  // corrigida ela seria core; nas duas lanes a classe C barra.
  const arvore = makeOffer({ itemId: '58220622668', title: 'Árvore de Natal LED Acrílica Mini Luz Noturna', keyword: 'feed top vendas', opportunity: { classification: 'C', total: 53.3 } });
  assert.match(coreClassGateReason(arvore), /classe C fora/);
});

test('correção 2: lane occasion nasce da keyword/categoria, nunca do título', () => {
  // Título natalino + busca genérica = core (era occasion antes do fix).
  const peloTitulo = makeOffer({ title: 'Árvore de Natal LED Acrílica', keyword: 'feed top vendas', category: 'iluminacao' });
  assert.equal(discoveryLaneOf(peloTitulo), 'core');
  const presenteTitulo = makeOffer({ title: 'Caneca presente aniversário engraçado', keyword: 'caneca termica', category: 'cozinha' });
  assert.equal(discoveryLaneOf(presenteTitulo), 'core');
  // Keyword/categoria de ocasião seguem gerando a lane occasion.
  const pelaKeyword = makeOffer({ title: 'Caneca termossensível', keyword: 'presente aniversario engracado', category: 'presentes' });
  assert.equal(discoveryLaneOf(pelaKeyword), 'occasion');
  const pelaCategoria = makeOffer({ title: 'Kit amigo secreto', keyword: 'kit presente', category: 'natal' });
  assert.equal(discoveryLaneOf(pelaCategoria), 'occasion');
  // Lane carimbada e validado não mudam.
  assert.equal(discoveryLaneOf(makeOffer({ discoveryLane: 'occasion', title: 'Produto comum', keyword: 'x' })), 'occasion');
  assert.equal(discoveryLaneOf(makeOffer({ validated: true, validatedTier: 'outlier', title: 'Produto Natal', keyword: 'natal' })), 'validated');
});

test('correção 3: keywords de Natal só até 25/12; pós-corte dezembro vira ano-novo/verão', () => {
  // Antes do corte, comportamento histórico preservado.
  assert.ok(occasionKeywordsForDate(spDate(2026, 12, 21, 10, 0))[0].includes('ceia'));
  assert.ok(occasionKeywordsForDate(spDate(2026, 12, 25, 23, 0)).some(k => /natal|ceia/.test(k)));
  assert.equal(isAfterNatalCutoff(spDate(2026, 12, 25, 23, 59)), false);
  // Depois do corte: nenhum termo natalino na rotação inteira.
  assert.equal(isAfterNatalCutoff(spDate(2026, 12, 26, 0, 1)), true);
  const posNatal = occasionKeywordsForDate(spDate(2026, 12, 29, 12, 0));
  assert.ok(posNatal.length > 0);
  assert.ok(posNatal.every(k => !/natal|ceia/.test(k)), `termo natalino vazou pós-corte: ${posNatal.join(' | ')}`);
  // Outros meses não são afetados pelo corte.
  assert.ok(occasionKeywordsForDate(spDate(2026, 11, 20, 10, 0))[0].includes('ceia'));
});

test('correção 3b: portão de data barra produto de Natal após 25/12 (caso real da árvore)', () => {
  const arvore = makeOffer({ itemId: '58220622668', title: 'Árvore de Natal LED Acrílica Mini Luz Noturna', keyword: 'feed top vendas', opportunity: { classification: 'B', total: 70 } });
  // Em 29/12 (quando postou de verdade), nem classe B salvaria.
  assert.match(occasionDateGateReason(arvore, spDate(2026, 12, 29, 12, 38)), /ocasião vencida/);
  // Antes do Natal, o mesmo produto não é barrado pelo portão de data.
  assert.equal(occasionDateGateReason(arvore, spDate(2026, 12, 20, 12, 0)), null);
  assert.equal(occasionDateGateReason(arvore, spDate(2026, 12, 25, 23, 59)), null);
  // Produto sem relação com Natal não é barrado em 29/12.
  const comum = makeOffer({ itemId: '777', title: 'Descascador elétrico de legumes', keyword: 'descascador' });
  assert.equal(occasionDateGateReason(comum, spDate(2026, 12, 29, 12, 0)), null);
  // Validado fiel e manual seguem as regras próprias.
  assert.equal(occasionDateGateReason({ ...arvore, validated: true }, spDate(2026, 12, 29, 12, 0)), null);
  assert.equal(occasionDateGateReason({ ...arvore, sourceDetail: 'manual' }, spDate(2026, 12, 29, 12, 0)), null);
});

test('correção 4: barracas camping e praia são UM mecanismo — teto e cooldown da família valem', () => {
  assert.equal(mechanismOf({ title: 'Barraca Camping Automática 4/5 Pessoas Impermeável' }), 'barraca');
  assert.equal(mechanismOf({ title: 'Barraca de Praia Automática KINVO UPF 50+ Proteção Solar' }), 'barraca');
  // Caso real 30/12: camping postada 15:10; praia tentou 15:34.
  const state = emptyState();
  state.posted['55209552919'] = { postedAt: spDate(2026, 12, 30, 15, 10).toISOString(), price: 239, title: 'Barraca Camping Automática 4/5 Pessoas' };
  const praia = { title: 'Barraca de Praia Automática KINVO UPF 50+' };
  const reason = mechanismCapReason(praia, state, spDate(2026, 12, 30, 15, 34));
  assert.ok(reason && reason.includes('barraca'), `esperava bloqueio da família barraca, veio: ${reason}`);
  // E na fila viva: uma barraca enfileirada bloqueia a segunda.
  const naFila = makeOffer({ itemId: '55209552919', title: 'Barraca Camping Automática 4/5 Pessoas' });
  const segunda = { itemId: '58271665085', title: 'Barraca de Praia Automática KINVO UPF 50+' };
  assert.match(queueCapReason(segunda, [naFila]), /fila: mecanismo barraca/);
});

test('correção 4b: teto de família por similaridade vale além do mecanismo outros', () => {
  const state = emptyState();
  const titulos = [
    'Projetor Galáxia Estrelas Quarto Luz Noturna Astronauta',
    'Projetor Galáxia Estrelas Quarto Luz Noturna Astronauta Controle',
    'Projetor Galáxia Estrelas Quarto Luz Noturna Astronauta Bluetooth',
  ];
  titulos.forEach((title, i) => {
    state.posted[`88${i}`] = { postedAt: spDate(2026, 12, 20 + i, 12, 0).toISOString(), price: 60, title };
  });
  const quarto = { title: 'Projetor Galáxia Estrelas Quarto Luz Noturna Astronauta USB' };
  assert.equal(mechanismOf(quarto), 'projetor'); // mecanismo classificado, não 'outros'
  assert.match(mechanismCapReason(quarto, state, spDate(2026, 12, 29, 12, 0)), /teto família similar/);
});

test('correção 5: mochila genérica é commodity bloqueada pelo mecanismo', () => {
  // Caso real (msg 255, 30/12): passou no número, reprovou no desejo.
  assert.equal(isCommodityTitle('Mochila de Viagem Multifuncional ROMANTIC CROWN'), true);
  assert.equal(isCommodityMechanism({ title: 'Mochila impermeável viagem antifurto' }), true);
  assert.equal(isCommodityTitle('Mochila escolar infantil'), true);
  // Vizinhos legítimos não são commodity pelo mecanismo.
  assert.equal(isCommodityMechanism({ title: 'Mala de viagem dobrável impermeável' }), false);
  assert.equal(isCommodityMechanism({ title: 'Bolsa térmica impermeável' }), false);
});

test('correção 6: afiador é mecanismo próprio; tesoura exige contexto', () => {
  // Caso real (msg 251, 28/12): afiador rotulado como 'tesoura'.
  assert.equal(mechanismOf({ title: 'Afiador Elétrico de Facas e Tesouras KEL' }), 'afiador');
  assert.equal(mechanismOf({ title: 'Afiador de facas elétrico USB' }), 'afiador');
  // Tesoura de verdade (a validada do Fábio) continua 'tesoura'.
  assert.equal(mechanismOf({ title: 'Tesoura 5 lâminas' }), 'tesoura');
  assert.equal(mechanismOf({ title: 'Tesoura cebolinha 5 lâminas cozinha' }), 'tesoura');
  // "Tesoura" solta, sem contexto, não classifica mais como tesoura.
  assert.notEqual(mechanismOf({ title: 'Kit tesoura e alicate unha' }), 'tesoura');
});
