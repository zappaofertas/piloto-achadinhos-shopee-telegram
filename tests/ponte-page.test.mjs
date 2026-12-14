/** Ponte do funil: 3 melhores do dia, botão único WhatsApp, Telegram secundário. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPontePage, topOffersOfDay, WHATSAPP_GROUP_URL } from '../dist/ponte-page.js';
import { makeOffer } from './helpers.mjs';

const NOW = new Date('2026-12-14T20:00:00.000Z'); // 17h SP
const today = '2026-12-14T15:00:00.000Z';
const yesterday = '2026-12-13T15:00:00.000Z';

test('topOffersOfDay pega as 3 melhores de hoje, sem similares', () => {
  const offers = [
    makeOffer({ itemId: '1', title: 'Mixer elétrico portátil', discountPct: 79, price: 18.69, postedAt: today }),
    makeOffer({ itemId: '2', title: 'Mixer elétrico recarregável portátil', discountPct: 70, price: 16.99, postedAt: today }),
    makeOffer({ itemId: '3', title: 'Garrafa térmica aço 500ml', discountPct: 40, price: 29.99, postedAt: today }),
    makeOffer({ itemId: '4', title: 'Organizador de bolsas acrílico', discountPct: 53, price: 35.49, postedAt: today }),
    makeOffer({ itemId: '5', title: 'Air fryer oven 11L', discountPct: 90, price: 349.9, postedAt: yesterday }),
  ];
  const top = topOffersOfDay(offers, NOW);
  assert.equal(top.length, 3);
  assert.ok(top.every((o) => o.postedAt === today));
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
  assert.match(html, new RegExp(`class="cta-main" href="${WHATSAPP_GROUP_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>Entrar no grupo grátis`));
  assert.match(html, /https:\/\/t\.me\/zappaoficial/);
  assert.match(html, /Preço conferido/);
  assert.match(html, /desconto oficial Shopee/);
  assert.doesNotMatch(html, /20 (ofertas|produtos)/i);
  // prova social fraca não aparece
  assert.doesNotMatch(html, /4,7/);
});
