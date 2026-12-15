/** Ponte do funil: 3 melhores do dia, botão único WhatsApp, Telegram secundário. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPontePage, topOffersOfDay, WHATSAPP_GROUP_URL } from '../dist/ponte-page.js';
import { makeOffer } from './helpers.mjs';

const NOW = new Date('2026-12-14T20:00:00.000Z'); // 17h SP
const today = '2026-12-14T15:00:00.000Z';
const yesterday = '2026-12-13T15:00:00.000Z';

test('topOffersOfDay pega as 3 mais apelativas recentes, sem similares nem item fraco', () => {
  const offers = [
    makeOffer({ itemId: '1', title: 'Mixer elétrico portátil', discountPct: 79, price: 18.69, postedAt: today }),
    makeOffer({ itemId: '2', title: 'Mixer elétrico recarregável portátil', discountPct: 70, price: 16.99, postedAt: today }),
    makeOffer({ itemId: '3', title: 'Garrafa térmica aço 500ml', discountPct: 40, price: 29.99, postedAt: today }),
    makeOffer({ itemId: '4', title: 'Organizador de bolsas acrílico', discountPct: 53, price: 35.49, postedAt: today }),
    makeOffer({ itemId: '5', title: 'Air fryer oven 11L', discountPct: 90, price: 349.9, postedAt: yesterday }),
  ];
  const top = topOffersOfDay(offers, NOW);
  assert.equal(top.length, 3);
  assert.ok(!top.some((o) => /garrafa/i.test(o.title)), 'garrafa térmica fraca fora');
  assert.equal(top.filter((o) => o.title.includes('Mixer')).length, 1);
});

test('ranking favorece achadinho uau/impulso e exclui utilidade genérica (caso real 14/12)', () => {
  const offers = [
    makeOffer({ itemId: '1', title: 'Kit Saco de Lixo Perfumado Lavanda 10L Anti Odor', discountPct: 53, price: 11.29, rating: 4.9, sold: 19012, category: 'cozinha', postedAt: today }),
    makeOffer({ itemId: '2', title: 'Batedor Misturador Mixer Elétrico para Bebidas 2 em 1', discountPct: 79, price: 18.69, rating: 4.8, sold: 13149, category: 'utensílios de cozinha', postedAt: today }),
    makeOffer({ itemId: '3', title: 'Faixas De Cabelo Para Crianças Scrunchie', discountPct: 67, price: 10, rating: 4.9, sold: 5750, category: 'faixa elástica', postedAt: today }),
    makeOffer({ itemId: '4', title: 'Organizador Bolsas Acrílico Transparente 3 Divisórias', discountPct: 53, price: 35.49, rating: 4.5, sold: 172, category: 'organizador', postedAt: today }),
    makeOffer({ itemId: '5', title: 'Travesseiro Cervical Ergonômico Memory', discountPct: 46, price: 169.14, rating: 4.9, sold: 6435, category: 'sono', postedAt: today }),
    makeOffer({ itemId: '6', title: 'Kit 2 Óleos Extraordinário Elseve 100ml', discountPct: 39, price: 69.9, rating: 5, sold: 43028, category: 'cabelo', postedAt: today }),
  ];
  const top = topOffersOfDay(offers, NOW);
  assert.equal(top.length, 3);
  assert.ok(!top.some((o) => /saco de lixo/i.test(o.title)), 'saco de lixo fora da ponte');
  assert.ok(!top.some((o) => o.price > 120), 'ticket alto fora do top 3');
  assert.equal(top[0].itemId, '2', 'mixer elétrico uau lidera');
});

test('página: botão grande WhatsApp novo, Telegram secundário, selos, sem 20/dia', () => {
  const html = renderPontePage(
    [makeOffer({ itemId: '1', title: 'Mixer elétrico', price: 18.69, discountPct: 79, rating: 4.7, sold: 136, postedAt: today })],
    { generatedAt: NOW.toISOString() },
  );
  assert.match(html, new RegExp(`class="cta-main[^"]*" href="${WHATSAPP_GROUP_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>Entrar no grupo grátis`));
  assert.match(html, /https:\/\/t\.me\/zappaoficial/);
  assert.match(html, /Preços conferidos em/);
  assert.match(html, /desconto oficial Shopee/);
  assert.doesNotMatch(html, /20 (ofertas|produtos)/i);
  // prova social fraca não aparece
  assert.doesNotMatch(html, /4,7/);
});

test('apelo máximo: gadget diferenciado vence faixa/garrafa/commodity (caso real 14/12)', () => {
  const recent = '2026-12-11T15:00:00.000Z';
  const offers = [
    makeOffer({ itemId: '1', title: 'Batedor Misturador Mixer Elétrico 2 em 1', discountPct: 79, price: 18.69, rating: 4.8, sold: 13149, category: 'utensílios', postedAt: today }),
    makeOffer({ itemId: '2', title: 'Liquidificador portátil mini USB sem fio 6 lâminas', discountPct: 57, price: 29.99, rating: 4.6, sold: 1000, category: 'liquidificador', postedAt: recent }),
    makeOffer({ itemId: '3', title: 'Relógio Smartwatch S20 Ultra 7 em 1 Tela Completa', discountPct: 73, price: 59.88, rating: 4.8, sold: 169, category: 'smartwatch', postedAt: recent }),
    makeOffer({ itemId: '4', title: 'Faixas De Cabelo Para Crianças Scrunchie', discountPct: 67, price: 10, rating: 4.9, sold: 5750, category: 'faixa', postedAt: today }),
    makeOffer({ itemId: '5', title: 'Garrafa térmica aço inoxidável 500ml', discountPct: 60, price: 29.99, rating: 5, sold: 454, category: 'garrafa', postedAt: today }),
    makeOffer({ itemId: '6', title: 'Kit 2 Óleos Extraordinário Elseve', discountPct: 39, price: 69.9, rating: 5, sold: 43028, category: 'cabelo', postedAt: today }),
    makeOffer({ itemId: '7', title: 'Capa Magsafe capinha celular fosca', discountPct: 52, price: 12.88, rating: 4.9, sold: 3800, category: 'capinha', postedAt: recent }),
  ];
  const top = topOffersOfDay(offers, NOW);
  assert.deepEqual(top.map((o) => o.itemId), ['1', '2', '3']);
});

test('trio fixado aprovado: caixa de som, air fryer oven, mixer (nesta ordem)', () => {
  const offers = [
    makeOffer({ itemId: '22392992790', title: 'Batedor Misturador Mixer Elétrico 2 em 1', price: 18.69, discountPct: 79, postedAt: today }),
    makeOffer({ itemId: '9', title: 'Smartwatch S20 Ultra 7 em 1', price: 59.88, discountPct: 73, postedAt: today }),
    makeOffer({ itemId: '58204705757', title: 'Air Fryer Oven Philco 11L 8 Funções', price: 349.9, discountPct: 27, postedAt: yesterday }),
    makeOffer({ itemId: '19199870733', title: 'INOVA Caixa De Som Bluetooth Portátil', price: 99.99, discountPct: 54, postedAt: '2026-12-10T17:39:59.000Z' }),
  ];
  const top = topOffersOfDay(offers, NOW);
  assert.deepEqual(top.map((o) => o.itemId), ['19199870733', '58204705757', '22392992790']);
  const html = renderPontePage(offers, { generatedAt: NOW.toISOString() });
  assert.match(html, /99,99/); assert.match(html, /349,90/); assert.match(html, /18,69/);
});
