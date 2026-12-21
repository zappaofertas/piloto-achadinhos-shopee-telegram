/** Dedup enrijecido (2026-12-14): itemId e título por tokens centrais
 * (>= 0,6 do título mais curto, >= 3 em comum), janela de 7 dias,
 * contra postados E contra a fila. Caso real: mixer elétrico postado
 * 14:18 e repetido 16:24 com outro itemId (Jaccard antigo ~0,58). */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commonCoreTokens,
  coreTitleTokens,
  dedupReason,
  isDuplicateById,
  isDuplicateByTitle,
  isSimilarTitle,
  jaccardSimilarity,
  normalizeTitle,
  pruneDuplicateQueue,
  mechanismOf,
  titleSimilarity,
} from '../dist/dedup.js';
import { enqueue } from '../dist/queue.js';
import { emptyState } from '../dist/state.js';
import { makeOffer, spDate } from './helpers.mjs';

const NOW = spDate(2026, 12, 10, 10, 0);
const DAY = 24 * 60 * 60 * 1000;

test('normalizeTitle: minúsculas, sem acento, sem pontuação, sem stopwords', () => {
  assert.deepEqual(normalizeTitle('Garrafa TÉRMICA de Inox 1 Litro!'), [
    'garrafa', 'termica', 'inox', 'litro',
  ]);
});

test('titleSimilarity: títulos iguais = 1; bem diferentes < 0,8', () => {
  assert.equal(titleSimilarity('Garrafa térmica inox 1 litro', 'Garrafa termica inox 1 litro'), 1);
  assert.ok(titleSimilarity('Garrafa térmica inox 1 litro', 'Fone bluetooth sem fio') < 0.8);
  assert.equal(titleSimilarity('', 'qualquer coisa'), 0);
  assert.equal(jaccardSimilarity(['a', 'b'], ['a', 'b', 'c']), 2 / 3);
});

test('tokens centrais: título curto contido no longo é o mesmo produto (regra nova)', () => {
  const a = 'Organizador de cozinha para gaveta e armário';
  const quaseIgual = 'Organizador de cozinha para gaveta e armário com divisória';
  const diferente = 'Organizador de cozinha para gaveta e armário com divisória ajustável';
  // Antes (Jaccard) o "diferente" passava; agora os 4 tokens centrais de
  // `a` estão todos no outro título -> bloqueia.
  assert.equal(titleSimilarity(a, quaseIgual), 1);
  assert.equal(titleSimilarity(a, diferente), 1);
  assert.ok(isSimilarTitle(a, diferente));
  assert.ok(!isSimilarTitle('Air Fryer Britânia 4,2L 1500W BFR38', 'Air Fryer Oven Philco 11L Visor 1800W PAF11B'));
});

test('CASO REAL 2026-12-14: mixer elétrico repetido é barrado (outro itemId)', () => {
  const postado1418 = 'Batedor Misturador Mixer Elétrico para Bebidas Leite Café Clara de Ovo 2 em 1';
  const repetido1624 = 'Batedor Misturador Mixer Elétrico portátil Recarregável Para Bebi Leite Café Ovo 2 em 1';
  // A regra antiga (Jaccard >= 0,8) deixava passar:
  assert.ok(jaccardSimilarity(normalizeTitle(postado1418), normalizeTitle(repetido1624)) < 0.8);
  // A nova: 7 tokens centrais em comum, similaridade 0,875 -> bloqueia.
  assert.equal(commonCoreTokens(postado1418, repetido1624), 7);
  assert.ok(titleSimilarity(postado1418, repetido1624) >= 0.6);
  assert.ok(isSimilarTitle(postado1418, repetido1624));
  assert.ok(!coreTitleTokens(repetido1624).includes('portatil'));
  const state = emptyState();
  state.posted['22392992790'] = { postedAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000).toISOString(), price: 18.69, title: postado1418 };
  const repetido = makeOffer({ itemId: '23794353497', title: repetido1624 });
  const postedTitles = [{ title: postado1418, postedAt: state.posted['22392992790'].postedAt }];
  assert.match(dedupReason(repetido, state, postedTitles, 7, NOW), /similar/);
});

test('janela de 7 dias: similar postado há 6 dias bloqueia; há 8 dias libera', () => {
  const titulo = 'Batedor Misturador Mixer Elétrico para Bebidas Leite Café Clara de Ovo 2 em 1';
  const ha6 = [{ title: titulo, postedAt: new Date(NOW.getTime() - 6 * DAY).toISOString() }];
  const ha8 = [{ title: titulo, postedAt: new Date(NOW.getTime() - 8 * DAY).toISOString() }];
  assert.equal(isDuplicateByTitle(titulo, ha6, 7, 0.6, NOW), true);
  assert.equal(isDuplicateByTitle(titulo, ha8, 7, 0.6, NOW), false);
});

test('fila: enqueue não deixa dois similares coexistirem (fica maior score)', () => {
  const a = makeOffer({ itemId: '1', score: 80, title: 'Batedor Misturador Mixer Elétrico para Bebidas Leite Café Clara de Ovo 2 em 1' });
  const b = makeOffer({ itemId: '2', score: 90, title: 'Batedor Misturador Mixer Elétrico portátil Recarregável Para Bebi Leite Café Ovo 2 em 1' });
  const c = makeOffer({ itemId: '3', score: 70, title: 'Fone bluetooth sem fio esportivo' });
  const q = enqueue([a], [b, c]);
  assert.deepEqual(q.map((o) => o.itemId), ['2', '3']);
});

test('pruneDuplicateQueue: remove similar a postado (7d) e duplicata interna da fila', () => {
  const state = emptyState();
  state.posted['9'] = { postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(), price: 18.69, title: 'Batedor Misturador Mixer Elétrico para Bebidas Leite Café Clara de Ovo 2 em 1' };
  const repetido = makeOffer({ itemId: '2', title: 'Batedor Misturador Mixer Elétrico portátil Recarregável Para Bebi Leite Café Ovo 2 em 1' });
  const livre = makeOffer({ itemId: '3', title: 'Garrafa térmica inox 500ml academia' });
  const livreDup = makeOffer({ itemId: '4', title: 'Garrafa Térmica Inox 500ml Portátil Academia' });
  const { queue, removed } = pruneDuplicateQueue([repetido, livre, livreDup], state, 7, NOW);
  assert.deepEqual(queue.map((o) => o.itemId), ['3']);
  assert.deepEqual(removed.map((o) => o.itemId), ['2', '4']);
});

test('isDuplicateById: postado há 1 dia bloqueia; há 6 dias libera; exatamente 5 dias libera', () => {
  const state = emptyState();
  state.posted['1'] = { postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(), price: 50 };
  state.posted['2'] = { postedAt: new Date(NOW.getTime() - 6 * DAY).toISOString(), price: 50 };
  state.posted['3'] = { postedAt: new Date(NOW.getTime() - 5 * DAY).toISOString(), price: 50 };
  assert.equal(isDuplicateById('1', state, 5, NOW), true);
  assert.equal(isDuplicateById('2', state, 5, NOW), false);
  assert.equal(isDuplicateById('3', state, 5, NOW), false);
  assert.equal(isDuplicateById('inexistente', state, 5, NOW), false);
});

test('isDuplicateByTitle: respeita a janela e ignora títulos antigos', () => {
  const recentes = [{ title: 'Garrafa térmica inox 1 litro', postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString() }];
  const antigos = [{ title: 'Garrafa térmica inox 1 litro', postedAt: new Date(NOW.getTime() - 6 * DAY).toISOString() }];
  assert.equal(isDuplicateByTitle('Garrafa termica inox 1 litro', recentes, 5, 0.8, NOW), true);
  assert.equal(isDuplicateByTitle('Garrafa termica inox 1 litro', antigos, 5, 0.8, NOW), false);
  assert.equal(isDuplicateByTitle('Fone bluetooth sem fio', recentes, 5, 0.8, NOW), false);
});

test('dedupReason: bloqueia por itemId primeiro, depois por título; null quando libera', () => {
  const state = emptyState();
  state.posted['1'] = { postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(), price: 50, title: 'Garrafa térmica inox 1 litro' };
  const mesmoId = makeOffer({ itemId: '1', title: 'Qualquer outra coisa' });
  const tituloParecido = makeOffer({ itemId: '2', title: 'Garrafa termica inox 1 litro' });
  const livre = makeOffer({ itemId: '3', title: 'Fone bluetooth sem fio' });
  const postedTitles = [{ title: 'Garrafa térmica inox 1 litro', postedAt: state.posted['1'].postedAt }];
  assert.match(dedupReason(mesmoId, state, postedTitles, 5, NOW), /já postado/);
  assert.match(dedupReason(tituloParecido, state, postedTitles, 5, NOW), /similar/);
  assert.equal(dedupReason(livre, state, postedTitles, 5, NOW), null);
});

test('CASO REAL 2026-12-21: braços musculosos pet repetido mesmo dia bloqueia outro item/loja/título', () => {
  const state=emptyState();
  state.posted['22298876929']={postedAt:NOW.toISOString(),price:30,title:'Acessório Braço Musculoso para Gatos - Dedo do Meio - Fantasia Halloween',category:'fantasia cachorro bracos musculosos'};
  const repetido=makeOffer({itemId:'23798745371',title:'Braços Musculosos para Gato ou Cachorro – Acessório Engraçado',category:'acessorio braco musculoso cachorro',keyword:'outra loja',validated:true});
  assert.equal(mechanismOf(repetido),'bracos-musculosos-pet');
  assert.match(dedupReason(repetido,state,[{itemId:'22298876929',title:state.posted['22298876929'].title,postedAt:NOW.toISOString()}],7,NOW),/teto mecanismo|similar/);
});
test('sinônimos colapsam: smartwatch, fone e caixa de som', () => {
  assert.equal(mechanismOf({category:'relógio smartwatch'}),'smartwatch');
  assert.equal(mechanismOf({category:'fone bluetooth sem fio'}),'fone');
  assert.equal(mechanismOf({category:'caixa de som portátil'}),'caixa-de-som');
});
test('validado repetido e categoria relógios: teto 1/dia bloqueia', () => {
  const state=emptyState(); state.posted['1']={postedAt:NOW.toISOString(),price:50,title:'Smartwatch A',category:'smartwatch'};
  const v=makeOffer({itemId:'2',title:'Relógio inteligente B diferente',category:'relógio smartwatch',validated:true});
  assert.match(dedupReason(v,state,[],7,NOW),/teto mecanismo smartwatch/);
});
test('prune: limpa excesso fila mantendo maior score; validado em cooldown fica', () => {
  const state=emptyState(); state.posted['9']={postedAt:NOW.toISOString(),price:50,title:'Smartwatch postado',category:'smartwatch'};
  const offers=[1,2,3].map(i=>makeOffer({itemId:String(i),title:['Fone alpha esportivo','Fone beta gamer rgb','Fone gama estudio pro'][i-1],category:i%2?'fone de ouvido':'fone bluetooth sem fio',score:100-i}));
  const validado=makeOffer({itemId:'8',title:'Relógio inteligente validado',category:'relógio smartwatch',validated:true,score:95});
  const {queue,removed}=pruneDuplicateQueue([...offers,validado],state,7,NOW);
  assert.deepEqual(queue.map(o=>o.itemId).sort(),['1','8']);
  assert.deepEqual(removed.map(o=>o.itemId).sort(),['2','3']);
});
