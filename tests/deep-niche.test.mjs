/**
 * NICHOS PROFUNDOS (Fábio, 2026-12-24 — "simplifique isso"):
 * nos nichos brinquedos, bebês/criança, pet, casa e acessórios,
 * materiais de construção/ferramentas, automotivo e casa e jardim
 * (+ vizinhos diretos), o julgamento de vendas simplifica:
 *  - mínimo de vendas = 300 (fora dos nichos segue 100);
 *  - 500+ vendas com nota ≥ 4,6 é PROVA FORTE: se o único corte for
 *    desconto entre 15% e 19% (piso 20%), o item PASSA com a exceção
 *    registrada (deepNicheExceptionNote / campo deepNicheException).
 * Fora dos nichos, nada muda. Estes testes travam a regra.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { deepNicheExceptionNote, effectiveMinSold, filterReason, isDeepNicheKeyword } from '../dist/run.js';
import { makeOffer, testConfig } from './helpers.mjs';

const cfg = testConfig(); // pisos: desconto 20, nota 4.6, vendas 100, preço 15–500

const petForte = (extra = {}) => makeOffer({
  itemId: '58260000001',
  title: 'Escova Vapor Pet Elétrica Recarregável LED 360',
  keyword: 'escova vapor pet',
  price: 59.9, discountPct: 17, rating: 4.8, sold: 800,
  ...extra,
});

// Título-fixture com diferencial comprovado (mesmo do run-cycle.test):
// o diferencial olha o TÍTULO; a keyword é o que define o nicho.
const foraDoNicho = (extra = {}) => makeOffer({
  itemId: '58260000002',
  title: 'Torneira Elétrica Visor Temperatura Giratória 360 Sensor',
  keyword: 'fone conducao ossea',
  price: 89.9, discountPct: 30, rating: 4.8, sold: 200,
  commission: 18, commissionRate: 20,
  ...extra,
});

test('nichos profundos: identificação pela keyword', () => {
  assert.equal(isDeepNicheKeyword('escova vapor pet'), true);
  assert.equal(isDeepNicheKeyword('tapete atividades bebe'), true);
  assert.equal(isDeepNicheKeyword('kit ferramentas completo'), true);
  assert.equal(isDeepNicheKeyword('aspirador de carro portatil'), true);
  assert.equal(isDeepNicheKeyword('mangueira expansivel jardim'), true);
  assert.equal(isDeepNicheKeyword('organizador giratorio cozinha'), true);
  assert.equal(isDeepNicheKeyword('fone conducao ossea'), false);
  assert.equal(isDeepNicheKeyword('teclado mecanico rgb'), false);
  assert.equal(isDeepNicheKeyword(undefined), false);
});

test('nichos profundos: piso de vendas 300 só nesses nichos', () => {
  assert.equal(effectiveMinSold(petForte(), cfg), 300);
  assert.equal(effectiveMinSold(makeOffer({ keyword: 'fone conducao ossea' }), cfg), 100);
  // 200 vendas: corta pelo piso de vendas no nicho profundo; fora dele,
  // o piso de vendas NÃO é o motivo de corte (outros portões são iguais).
  assert.match(filterReason(petForte({ discountPct: 30, sold: 200 }), cfg), /vendas 200 abaixo de 300/);
  assert.doesNotMatch(filterReason(foraDoNicho(), cfg) ?? '', /vendas/);
});

test('nichos profundos: exceção de desconto 15–19% com prova forte (500+ vendas)', () => {
  // Único corte seria o desconto (17% < 20%): passa, com exceção registrada.
  assert.equal(filterReason(petForte(), cfg), null);
  assert.match(deepNicheExceptionNote(petForte(), cfg), /exceção nichos profundos/);
  // Fora do nicho, o mesmo desconto corta.
  const fora = foraDoNicho({ itemId: '58260000003', discountPct: 17, sold: 800 });
  assert.match(filterReason(fora, cfg), /desconto 17% abaixo do mínimo 20%/);
  assert.equal(deepNicheExceptionNote(fora, cfg), null);
  // Sem prova forte (400 vendas), a exceção não se aplica.
  assert.match(filterReason(petForte({ sold: 400 }), cfg), /desconto 17% abaixo do mínimo 20%/);
  // Desconto abaixo de 15% não é "margem pequena": corta mesmo com prova forte.
  assert.match(filterReason(petForte({ discountPct: 14 }), cfg), /desconto 14% abaixo do mínimo 20%/);
  // Nota abaixo do piso: a exceção não se aplica (nota segue valendo) e
  // o item continua cortado.
  assert.equal(deepNicheExceptionNote(petForte({ rating: 4.5 }), cfg), null);
  assert.notEqual(filterReason(petForte({ rating: 4.5 }), cfg), null);
});
