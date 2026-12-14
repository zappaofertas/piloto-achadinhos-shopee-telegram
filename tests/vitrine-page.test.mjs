/** Vitrine/lojinha: grade de todas as postadas, busca, filtro e UTM. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { emptyState } from '../dist/state.js';
import { generateVitrinePage, renderVitrinePage, vitrineLink } from '../dist/vitrine-page.js';
import { makeOffer, makeTempDir } from './helpers.mjs';

test('vitrineLink adiciona UTM instagram/vitrine e rejeita link inválido', () => {
  assert.equal(
    vitrineLink(makeOffer({ affiliateUrl: 'https://s.shopee.com.br/abc' })),
    'https://s.shopee.com.br/abc?utm_source=instagram&utm_medium=vitrine',
  );
  assert.equal(
    vitrineLink(makeOffer({ affiliateUrl: 'https://s.shopee.com.br/abc?x=1' })),
    'https://s.shopee.com.br/abc?x=1&utm_source=instagram&utm_medium=vitrine',
  );
  assert.equal(vitrineLink(makeOffer({ affiliateUrl: 'javascript:alert(1)' })), '');
});

test('página traz foto, preço, % off, nota/vendidos, botão e filtro por categoria', () => {
  const html = renderVitrinePage([
    makeOffer({
      itemId: '1',
      title: 'Air Fryer Philco 11L',
      price: 349.9,
      discountPct: 27,
      rating: 5,
      sold: 15389,
      category: 'air fryer',
      imageUrl: 'https://cf.shopee.com.br/file/abc',
      affiliateUrl: 'https://s.shopee.com.br/xyz',
    }),
  ]);
  assert.match(html, /Air Fryer Philco 11L/);
  assert.match(html, /R\$\s?349,90/);
  assert.match(html, /−27%/);
  assert.match(html, /⭐ 5/);
  assert.match(html, /vendidos/);
  assert.match(html, /Ver na Shopee/);
  assert.match(html, /utm_source=instagram&amp;utm_medium=vitrine/);
  assert.match(html, /data-cat="air fryer"/);
  assert.match(html, /id="search"/);
  assert.doesNotMatch(html, /20 ofertas/i);
  // Mini landing: hero, CTA dominante do Telegram, WhatsApp, selos e sticky.
  assert.match(html, /Achadinhos da Shopee antes de acabar/);
  assert.match(html, /logo-zappa\.webp/);
  assert.match(html, /class="cta-telegram" href="https:\/\/t\.me\/zappaoficial"><svg viewBox="0 0 24 24" fill="currentColor"[^>]*>.*Grupo de ofertas no Telegram/);
  assert.match(html, /\.cta-telegram \{[^}]*background: #229ED9; color: #fff; font-weight: 900; font-size: 20px/);
  assert.ok(
    html.indexOf('class="cta-telegram"') < html.indexOf('class="cta-whatsapp"'),
    'Telegram vem antes do WhatsApp no hero',
  );
  // Sem botão de Instagram: quem abre pela bio já está no Instagram.
  assert.doesNotMatch(html, /cta-instagram|Seguir no Instagram/);
  assert.match(html, /grátis · direto no seu Telegram · sem spam/);
  assert.match(html, /class="cta-whatsapp" href="https:\/\/chat\.whatsapp\.com\/I5bFUbSpmHbHf4riXdj11W"><svg viewBox="0 0 16 16" fill="currentColor"[^>]*>.*Grupo de ofertas no WhatsApp/);
  assert.doesNotMatch(html, /💬 Grupo de ofertas no WhatsApp/);
  assert.match(html, /\.cta-whatsapp \{[^}]*background: #25D366; color: #fff/);
  assert.match(html, /✓ Preço conferido/);
  assert.match(html, /class="sticky-cta" id="sticky-cta"><a href="https:\/\/t\.me\/zappaoficial">⚡ Grupo de ofertas no Telegram/);
  // Sticky escondido na primeira tela; só aparece depois de rolar.
  assert.match(html, /\.sticky-cta \{[^}]*transform: translateY\(110%\); visibility: hidden/);
  assert.match(html, /sticky\.classList\.toggle\('visible', window\.scrollY > window\.innerHeight \* 0\.6\)/);
});

test('gera a página das postadas com snapshot, mais nova primeiro', async () => {
  const dir = makeTempDir();
  const state = emptyState();
  state.posted = {
    antigo: {
      postedAt: '2026-12-10T10:00:00.000Z',
      price: 10,
      title: 'Produto antigo',
      category: 'fitness',
      imageUrl: 'https://cf.shopee.com.br/file/a',
      affiliateUrl: 'https://s.shopee.com.br/a',
      discountPct: 10,
      rating: 4.9,
      sold: 100,
    },
    novo: {
      postedAt: '2026-12-13T10:00:00.000Z',
      price: 20,
      title: 'Produto novo',
      category: 'sono',
      imageUrl: 'https://cf.shopee.com.br/file/b',
      affiliateUrl: 'https://s.shopee.com.br/b',
      discountPct: 20,
      rating: 5,
      sold: 200,
    },
    semSnapshot: { postedAt: '2026-12-13T11:00:00.000Z', price: 30 },
  };
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state));
  const outDir = join(dir, 'vitrine');
  const result = await generateVitrinePage({ statePath, outDir });
  assert.equal(result.offers, 2);
  assert.ok(existsSync(result.pagePath));
  const html = readFileSync(result.pagePath, 'utf-8');
  assert.ok(html.indexOf('Produto novo') < html.indexOf('Produto antigo'));
});
