import test from 'node:test';
import assert from 'node:assert/strict';
import { curateDisplay, isDisplayWorthy } from '../dist/display-curation.js';

test('curadoria exibição: commodity fraco fora, mecanismo fica (Fábio 22/12)', () => {
  for (const title of [
    'Termômetro Infravermelho Digital Laser', 'Rodos Mop Mágico Giratório',
    'Ducha Higiênica Banheiro', 'Bermuda Short Masculino', 'Cama Pet Suspensa',
    'Aquecedor e Secador de Sapatos', 'Para-Sol Automotivo Dobrável',
  ]) assert.equal(isDisplayWorthy({ title, opportunityClass: 'C' }), false, title);
  for (const title of [
    'Tomada De Parede Inteligente Wifi', 'Tampa de Válvula LED para Pneu',
    'Câmera wifi ip giratória 360 bocal', 'Tesoura De Ervas 5 Lâminas',
    'Mini Chapinha Sem Fio Recarregável', 'Moto Serra Elétrica',
  ]) assert.equal(isDisplayWorthy({ title, opportunityClass: 'C' }), true, title);
  assert.equal(isDisplayWorthy({ title: 'Kit DIY Magic Water Gel', opportunityClass: 'E', discoveryLane: 'validated' }), true);
});

test('curadoria exibição: teto 2 por família repetida', () => {
  const items = [1, 2, 3, 4].map((n) => ({ title: `Smartwatch Relógio Inteligente modelo ${n}` }));
  assert.equal(curateDisplay(items).length, 2);
});

test('curadoria exibição: commodity do topo fora e fortes promovidos (Fábio 22/12)', () => {
  for (const title of ['Maquina De Cortar Cabelo Kemei', 'Depilador Elétrico', 'Moedor de Café Elétrico', 'Irrigador Oral Portátil'])
    assert.equal(isDisplayWorthy({ title, opportunityClass: 'C' }), false, title);
  const out = curateDisplay([
    { title: 'Smartwatch Relógio Inteligente' },
    { title: 'Kit DIY Magic Water Gel' },
    { title: 'Tampa de Válvula LED para Pneu' },
    { title: 'Câmera wifi bocal 360' },
  ]).map((x) => x.title);
  assert.deepEqual(out.slice(0, 3), ['Tampa de Válvula LED para Pneu', 'Câmera wifi bocal 360', 'Kit DIY Magic Water Gel']);
});
