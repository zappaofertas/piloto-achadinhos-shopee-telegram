/** Score 0–100 (limiar 60): pesos e limites. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commissionPoints,
  discountPoints,
  passesScore,
  ratingPoints,
  scoreBreakdown,
  scoreOffer,
  soldPoints,
} from '../dist/scoring.js';

test('desconto: 0% = 0, 35% = 17,5, 70% = 35 (teto), 100% continua 35', () => {
  assert.equal(discountPoints(0), 0);
  assert.equal(discountPoints(35), 17.5);
  assert.equal(discountPoints(70), 35);
  assert.equal(discountPoints(100), 35);
  assert.equal(discountPoints(-5), 0);
  assert.equal(discountPoints(Number.NaN), 0);
});

test('comissão: 0 = 0, R$ 0,50 ~ 3,5, R$ 5 ~ 15,6, R$ 10+ = 20 (teto)', () => {
  assert.equal(commissionPoints(0), 0);
  assert.ok(commissionPoints(0.5) > 3 && commissionPoints(0.5) < 4);
  assert.ok(commissionPoints(5) > 15 && commissionPoints(5) < 16);
  assert.equal(commissionPoints(10), 20);
  assert.equal(commissionPoints(100), 20);
});

test('vendas: 50 ~ 12,8 pts; 10000 = 30 (teto)', () => {
  assert.ok(soldPoints(50) > 12 && soldPoints(50) < 13);
  assert.equal(soldPoints(10000), 30);
  assert.equal(soldPoints(0), 0);
});

test('avaliação: abaixo de 4,0 = 0; 4,5 = 7,5; 5,0 = 15', () => {
  assert.equal(ratingPoints(3.9), 0);
  assert.equal(ratingPoints(4.0), 0);
  assert.equal(ratingPoints(4.5), 7.5);
  assert.equal(ratingPoints(5.0), 15);
});

test('score total é 0–100 e o limiar padrão é 60', () => {
  const boa = { title:'Descascador elétrico automático de legumes', price:49.9, originalPrice:99.9, discountPct: 50, commission: 4.99, sold: 1200, rating: 4.8 };
  const breakdown = scoreBreakdown(boa);
  assert.ok(breakdown.total >= 60 && breakdown.total <= 100);
  assert.equal(scoreOffer(boa), breakdown.total);
  assert.equal(passesScore(boa), true);
  assert.equal(passesScore(boa, 60), true);
  assert.equal(passesScore(boa, 100), false);

  // Oferta fraca: desconto 20%, comissão R$ 0,50, 50 vendas, nota 4,0.
  const fraca = { discountPct: 20, commission: 0.5, sold: 50, rating: 4.0 };
  assert.ok(scoreOffer(fraca) < 60);
  assert.equal(passesScore(fraca), false);
});

test('score nunca passa de 100 mesmo com números extremos', () => {
  const extrema = { title:'Projetor galáxia led sensor pet presente', price:50, originalPrice:5000, discountPct: 99, commission: 999, sold: 999999, rating: 5.0, priceHistory:[5000] };
  assert.ok(scoreOffer(extrema) >= 95 && scoreOffer(extrema) <= 100);
});

import { impulsePoints } from '../dist/scoring.js';

test('impulso/uau: ticket baixo + desconto forte + vendas + comissão + título diferenciado', () => {
  const uau = { price: 24.9, discountPct: 60, sold: 8000, commissionRate: 12, title: 'Mini Organizador Magnético Dobrável LED USB' };
  assert.equal(impulsePoints(uau), 12); // teto do bônus
  const comum = { price: 349.9, discountPct: 27, sold: 200, commissionRate: 3, title: 'Air Fryer Oven 11L' };
  assert.equal(impulsePoints(comum), 1); // ticket desejo 200–400
  const base = { discountPct: 40, commission: 2, sold: 1000, rating: 4.7 };
  assert.ok(scoreOffer({ ...base, price: 29.9, commissionRate: 10, title: 'Mini massageador portátil' }) > scoreOffer(base));
});

import { isCommodityTitle } from '../dist/scoring.js';

test('anti-lojinha: commodity de hoje bloqueada/penalizada, gadget diferenciado passa', () => {
  for (const t of [
    'Kit Saco de Lixo Perfumado Lavanda 10L 40 Sacos',
    'Percarbonato Calisul Tira Manchas Roupas',
    'De 100-300pcs Faixas De Cabelo Para Crianças Scrunchie',
    '10 Peças Laços De Cabelo Elásticos Macios',
    'Pasta Sanfonada Para Documento A4',
    'Tampa com canudo para Copo Termico 1200ML',
  ]) assert.equal(isCommodityTitle(t), true, t);
  for (const t of [
    'Batedor Misturador Mixer Elétrico 2 em 1',
    'Air Fryer Oven Philco 11L',
    'Caixa de Som Bluetooth Portátil',
    'Organizador Bolsas Acrílico Transparente',
  ]) assert.equal(isCommodityTitle(t), false, t);
  // Mesmo com vendas em massa e desconto alto, commodity não atinge o limiar.
  const lixo = { price: 11.29, discountPct: 53, commission: 1, sold: 19012, rating: 4.9, commissionRate: 8, title: 'Kit Saco de Lixo Perfumado 40 Sacos' };
  assert.ok(scoreOffer(lixo) < 60, `score lixo=${scoreOffer(lixo)}`);
});

test('ticket: faixa de achadinho R$25–90 vale mais que barato de lojinha', () => {
  const base = { discountPct: 50, sold: 2000, commissionRate: 5, title: 'Mini massageador portátil' };
  assert.ok(impulsePoints({ ...base, price: 49.9 }) > impulsePoints({ ...base, price: 11.29 }));
  assert.ok(impulsePoints({ ...base, price: 99.9 }) > impulsePoints({ ...base, price: 11.29 }));
});

import { differentialOf, differentialReason } from '../dist/scoring.js';

test('diferencial: batido sem sinal fora, demonstrável/especializado passa', () => {
  const batidos = [
    { title: 'Jogo de Panelas Antiaderente 10 Peças', discountPct: 23, sold: 2989 },
    { title: 'Chaleira Jarra Elétrica Inox 1.8L', discountPct: 24, sold: 12481 },
    { title: 'Smartwatch Relógio Inteligente Bluetooth', discountPct: 55, sold: 5000 },
    { title: 'Óleo Nutritivo 3 Em 1 120ml', discountPct: 28, sold: 11957 },
  ];
  for (const o of batidos) assert.match(differentialReason(o), /batido sem mecanismo novo/, o.title);
  const bons = [
    { title: 'Torneira Elétrica Visor de Temperatura Giratória 360', price:114.99, originalPrice:198.26, discountPct: 42, sold: 190 },
    { title: 'Descascador Elétrico Automático de Legumes', price:57.99, originalPrice:99.98, discountPct: 42, sold: 648 },
    { title: 'Guarda-chuva cápsula impermeável viagem', price:39.9, originalPrice:79.9, discountPct: 50, sold: 3986 },
    { title: 'Bebedouro Automático Pet Sensor USB Sem Esforço', price:64.99, originalPrice:99.98, discountPct: 35, sold: 800 },
  ];
  for (const o of bons) assert.equal(differentialReason(o), null, o.title);
  assert.ok(differentialOf(bons[0]).categories.length >= 3);
  assert.equal(differentialReason({ ...batidos[0], validated: true, validatedTier:'outlier' }), null);
  // Recente fiel isento: curadoria + reação substituem o diferencial.
  assert.equal(differentialReason({ ...batidos[0], validated: true, validatedTier:'recent' }), null);
  assert.match(differentialReason({ ...batidos[0], validatedTier:'adjacent' }), /batido/);
  assert.equal(differentialReason({ ...batidos[0], sourceDetail: 'manual' }), null);
  // Score premia diferencial e penaliza batido fraco.
  const base = { discountPct: 40, commission: 3, sold: 1000, rating: 4.8, price: 49.9 };
  assert.ok(scoreOffer({ ...base, title: 'Descascador Elétrico Automático de Legumes' }) >
            scoreOffer({ ...base, title: 'Jogo de Panelas Antiaderente' }));
});
