/** Fila: ordenada por score, sem duplicar itemId. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { countByCategory, dequeue, dequeueDiverse, enqueue, queueSize, removeFromQueue } from '../dist/queue.js';
import { makeOffer } from './helpers.mjs';

test('enqueue ordena por score decrescente e não duplica itemId', () => {
  const a = makeOffer({ itemId: '1', score: 70 });
  const b = makeOffer({ itemId: '2', score: 90 });
  const c = makeOffer({ itemId: '3', score: 80 });
  const q = enqueue([], [a, b, c]);
  assert.deepEqual(q.map((o) => o.itemId), ['2', '3', '1']);
  const q2 = enqueue(q, [makeOffer({ itemId: '2', score: 99 }), makeOffer({ itemId: '4', score: 60 })]);
  assert.equal(queueSize(q2), 4);
  assert.equal(q2.find((o) => o.itemId === '2').score, 90); // o duplicado não entrou
});

test('dequeue devolve o maior score e o resto; fila vazia devolve null', () => {
  const q = enqueue([], [makeOffer({ itemId: '1', score: 70 }), makeOffer({ itemId: '2', score: 90 })]);
  const { next, rest } = dequeue(q);
  assert.equal(next.itemId, '2');
  assert.deepEqual(rest.map((o) => o.itemId), ['1']);
  assert.deepEqual(dequeue([]), { next: null, rest: [] });
});

test('removeFromQueue tira só o itemId pedido', () => {
  const q = [makeOffer({ itemId: '1' }), makeOffer({ itemId: '2' })];
  assert.deepEqual(removeFromQueue(q, '1').map((o) => o.itemId), ['2']);
});

test('dequeueDiverse evita a categoria do post anterior quando há alternativa', () => {
  const foneTop = makeOffer({ itemId: '1', title: 'Fone de ouvido bluetooth alpha', score: 90, category: 'fone de ouvido', keyword: 'fone de ouvido' });
  const garrafa = makeOffer({ itemId: '2', title: 'Garrafa térmica inox beta', score: 70, category: 'garrafa térmica', keyword: 'garrafa térmica' });
  const q = enqueue([], [foneTop, garrafa]);
  // Último post foi fone: mesmo com score menor, a garrafa sai primeiro.
  const { next, rest } = dequeueDiverse(q, new Set(), new Set(['fone de ouvido']));
  assert.equal(next.itemId, '2');
  assert.deepEqual(rest.map((o) => o.itemId), ['1']);
  // Sem categoria a evitar, volta o maior score.
  assert.equal(dequeueDiverse(q, new Set(), new Set()).next.itemId, '1');
});

test('dequeueDiverse nunca devolve categoria bloqueada; sem alternativa, não posta', () => {
  const a = makeOffer({ itemId: '1', title: 'Fone de ouvido bluetooth alpha', score: 90, category: 'fone de ouvido', keyword: 'fone de ouvido' });
  const b = makeOffer({ itemId: '2', title: 'Fone de ouvido bluetooth beta', score: 80, category: 'fone de ouvido', keyword: 'fone de ouvido' });
  const q = enqueue([], [a, b]);
  const blocked = dequeueDiverse(q, new Set(['fone de ouvido']), new Set());
  assert.equal(blocked.next, null);
  assert.deepEqual(blocked.rest.map((o) => o.itemId), ['1']); // fila curta: 1/mecanismo
  // Com outra categoria na fila, ela sai mesmo com score menor.
  const c = makeOffer({ itemId: '3', title: 'Mochila viagem antifurto', score: 60, category: 'mochila', keyword: 'mochila' });
  const q2 = enqueue([], [a, b, c]);
  assert.equal(dequeueDiverse(q2, new Set(['fone de ouvido']), new Set()).next.itemId, '3');
});

test('countByCategory conta por categoria (keyword de origem)', () => {
  const q = [
    makeOffer({ itemId: '1', title:'Fone alpha', category: 'fone de ouvido' }),
    makeOffer({ itemId: '2', title:'Fone beta', category: 'fone de ouvido' }),
    makeOffer({ itemId: '3', title:'Mochila viagem', category: 'mochila' }),
  ];
  const counts = countByCategory(q);
  assert.equal(counts.get('fone'), 2); // sinônimo normalizado
  // Auditoria 2026-12-23: produto sem regra na taxonomia cai em
  // 'outros' (com teto próprio), não num slug do próprio título.
  assert.equal(counts.get('outros'), 1);
});

test('validado fura fila/avoid, nunca teto/cooldown', () => {
  const top = makeOffer({ itemId: '1', title:'Fone alpha', score: 99, category: 'fone', keyword: 'fone' });
  const validado = makeOffer({ itemId: '2', score: 60, validated: true, validatedTier: 'outlier', title:'Fita led rgb sensor', category: 'led', keyword: 'led' });
  const q = enqueue([], [top, validado]);
  assert.equal(q[0].itemId, '2');
  assert.equal(dequeue(q).next.itemId, '2');
  // Avoid não segura validado; teto (blocked) segura e outra sai.
  assert.equal(dequeueDiverse(q, new Set(), new Set(['led'])).next.itemId, '2');
  assert.equal(dequeueDiverse(q, new Set(['led']), new Set()).next.itemId, '1');
});

test('enqueue: teto fila 1/mecanismo com sinônimos smartwatch/fone/caixa', () => {
  const mk=(id,title,category,score)=>makeOffer({itemId:id,title,category,keyword:category,score});
  const q=enqueue([],[
    mk('1','Smartwatch X tela amoled','smartwatch',90),mk('2','Relógio Smartwatch Y pulseira','relógio smartwatch',80),mk('3','Smart Watch Z esportivo','relogio inteligente',70),
    mk('4','Fone ouvido A','fone de ouvido',90),mk('5','Fone bluetooth B','fone bluetooth sem fio',80),mk('6','Earbuds C','fone',70),
    mk('7','Caixa som bluetooth A','caixa de som bluetooth',90),mk('8','Caixa som portátil B','caixa de som portátil',80),mk('9','Speaker bluetooth C','caixa de som',70),
  ]);
  assert.deepEqual(q.map(o=>o.itemId).sort(),['1','4','7']);
});
