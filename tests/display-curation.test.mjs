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
