/** Subdivisão projetor (2026-12-24, referência enviada pelo Fábio —
 * carrossel @achadinhosda.manaa 09/12, CTA "PROJETOR"): projetor
 * INTERATIVO de chão (jogo/movimento/fitness projetado no piso) é
 * mecanismo diferente do projetor de ambiente (estrelas/galáxia/
 * natalino, postado 23/12). A subdivisão NÃO fura o cooldown de 48h:
 * ele vale integralmente dentro de cada sub-mecanismo. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mechanismOf,
  broadCategoryOf,
  mechanismCapReason,
  MECHANISM_MIN_GAP_HOURS,
} from '../dist/dedup.js';
import { emptyState } from '../dist/state.js';

test('taxonomia: projetor interativo de chão ganha mecanismo próprio', () => {
  assert.equal(mechanismOf({ title: 'Projetor Interativo De Chão Para Crianças Jogos Infantis Brinquedo Educativo' }), 'projetor-interativo');
  assert.equal(mechanismOf({ title: 'Projetor De Piso Interativo Sistema De Fitness Jogos De Movimento Em Casa' }), 'projetor-interativo');
  assert.equal(mechanismOf({ title: 'Projetor Interativo Jogos Vôlei De Chão Futebol Família Sem Tela' }), 'projetor-interativo');
});

test('taxonomia: ordem invertida (tapete/interativo antes de projetor) também é interativo', () => {
  // Caso real do ciclo 51636676554: o anúncio fiel da fatia "tapete
  // interativo" casou os termos de fidelidade mas caiu em 'outros'
  // porque "interativo" vinha ANTES de "projetor" no título.
  assert.equal(mechanismOf({ title: 'Tapete Interativo Projetor De Jogos Para Crianças Brinquedo De Chão' }), 'projetor-interativo');
  assert.equal(mechanismOf({ title: 'Brinquedo Interativo Com Projeção No Chão Jogos De Movimento Projetor Infantil' }), 'projetor-interativo');
  // Tapete interativo SEM projetor/projeção não é este mecanismo:
  assert.notEqual(mechanismOf({ title: 'Tapete Interativo Musical Para Bebê Com Luzes E Sons' }), 'projetor-interativo');
});

test('taxonomia: projetor de ambiente segue no mecanismo projetor', () => {
  assert.equal(mechanismOf({ title: '2 em 1 Projetor de Estrelas USB Luz Noturna Ajustável Lâmpada de Atmosfera Galáxia para Interior de Carro, Casa, Quarto' }), 'projetor');
  assert.equal(mechanismOf({ title: 'Projetor Natalino Refletor Luzes de Natal Com 16 Desenhos 3D A Laser Decorativo Bivolt Portátil' }), 'projetor');
  assert.equal(mechanismOf({ title: 'Mini Projetor Portátil 4K WiFi Home Theater Cinema em Casa' }), 'projetor');
});

test('categoria ampla: interativo é brinquedo/jogo, ambiente é decoração', () => {
  assert.equal(broadCategoryOf({ title: 'Projetor Interativo De Chão Jogos' }), 'infantil');
  assert.equal(broadCategoryOf({ title: 'Projetor de Estrelas Galáxia Luz Noturna' }), 'decoracao');
});

test('cooldown 48h NÃO cruza: estrelas postado há ~26h não bloqueia o interativo', () => {
  const state = emptyState();
  state.posted['58271665085'] = {
    postedAt: '2026-12-23T14:55:11.695Z', // post real do projetor de estrelas
    price: 39.9, title: '2 em 1 Projetor de Estrelas USB Luz Noturna Ajustável Lâmpada de Atmosfera Galáxia para Interior de Carro, Casa, Quarto,',
    category: 'projetor estrelas',
  };
  const candidate = { title: 'Projetor Interativo De Chão Jogos De Movimento Fitness Em Família', category: 'projetor interativo' };
  const now = new Date('2026-12-24T17:15:00.000Z'); // ~26h depois
  assert.equal(mechanismCapReason(candidate, state, now), null);
});

test('cooldown 48h segue valendo DENTRO do projetor-interativo', () => {
  const state = emptyState();
  state.posted['999'] = {
    postedAt: '2026-12-23T20:00:00.000Z', // 17:00 SP de 23/12
    price: 189.9, title: 'Projetor Interativo De Chão Jogos Infantis Brinquedo De Movimento',
    category: 'projetor interativo',
  };
  const candidate = { title: 'Projetor De Piso Interativo Fitness Jogos Em Casa', category: 'projetor interativo' };
  const now = new Date('2026-12-24T17:15:00.000Z'); // ~21h depois, outro dia SP
  const reason = mechanismCapReason(candidate, state, now);
  assert.ok(reason && reason.includes('cooldown mecanismo projetor-interativo'), `esperava cooldown do sub-mecanismo, veio: ${reason}`);
  const afterGap = new Date(new Date('2026-12-23T20:00:00.000Z').getTime() + (MECHANISM_MIN_GAP_HOURS + 2) * 3600000);
  // Até 2026-12-30, passar o gap de 48h LIBERAVA o sub-mecanismo.
  // A regra 29 (Fábio, 2026-12-31) acabou com essa liberação: o gap
  // é só ritmo — dentro da memória de 30 dias o mesmo mecanismo
  // segue bloqueado, e a liberação é aos 31 dias.
  const afterGapReason = mechanismCapReason(candidate, state, afterGap);
  assert.ok(afterGapReason && afterGapReason.includes('memória anti-repetição de 30 dias'), `esperava memória de 30 dias após o gap, veio: ${afterGapReason}`);
  const afterMemory = new Date(new Date('2026-12-23T20:00:00.000Z').getTime() + 31 * 24 * 3600000);
  assert.equal(mechanismCapReason(candidate, state, afterMemory), null);
  // E no MESMO dia SP, o teto 1/dia do sub-mecanismo também bloqueia:
  const sameDay = emptyState();
  sameDay.posted['998'] = {
    postedAt: '2026-12-24T12:00:00.000Z', // 09:00 SP de 24/12
    price: 189.9, title: 'Projetor Interativo De Chão Jogos Infantis',
    category: 'projetor interativo',
  };
  const reasonToday = mechanismCapReason(candidate, sameDay, now);
  assert.ok(reasonToday && reasonToday.includes('projetor-interativo'), `esperava teto do sub-mecanismo, veio: ${reasonToday}`);
});
