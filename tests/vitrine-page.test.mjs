/** Vitrine/lojinha: grade de todas as postadas, busca, filtro e UTM. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { emptyState } from '../dist/state.js';
import {
  dedupeSimilarOffers,
  generateVitrinePage,
  loadVitrineExtras,
  mergeVitrineExtras,
  renderVitrinePage,
  strongSocialProof,
  vitrineLink,
} from '../dist/vitrine-page.js';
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
  // Topo compacto (teste real 2026-12-14): quem entra tem que entender
  // na primeira tela que é vitrine/loja — comprar aqui ou entrar nos grupos,
  // com a grade de produtos visível sem rolar muito. Sem barra fixa.
  assert.match(html, /Vitrine de ofertas: compre aqui ou entre nos grupos/);
  assert.match(html, /Toque num produto abaixo para comprar na Shopee/);
  assert.match(html, /logo-zappa\.webp/);
  assert.match(html, /\.logo \{ width: 46px/);
  assert.match(html, /class="cta-row"/);
  assert.match(html, /\.cta-row \{ display: flex; gap: 8px/);
  assert.match(html, /class="cta-telegram" href="https:\/\/t\.me\/zappaoficial"><svg viewBox="0 0 24 24" fill="currentColor"[^>]*>.*Grupo no Telegram/);
  assert.match(html, /\.cta-telegram \{ flex: 1;[^}]*background: #229ED9; color: #fff; font-weight: 900; font-size: 15px/);
  assert.ok(
    html.indexOf('class="cta-telegram"') < html.indexOf('class="cta-whatsapp"'),
    'Telegram vem antes do WhatsApp, lado a lado',
  );
  // Sem botão de Instagram: quem abre pela bio já está no Instagram.
  assert.doesNotMatch(html, /cta-instagram|Seguir no Instagram/);
  assert.match(html, /class="cta-whatsapp" href="https:\/\/chat\.whatsapp\.com\/DzDu0OBWP9JFYavammdHAk"><svg viewBox="0 0 16 16" fill="currentColor"[^>]*>.*Grupo no WhatsApp/);
  assert.doesNotMatch(html, /💬 Grupo/);
  assert.match(html, /\.cta-whatsapp \{ flex: 1;[^}]*background: #25D366; color: #fff/);
  // Selos em uma linha só.
  assert.match(html, /<div class="seals">✓ Preço conferido · ✓ Desconto oficial Shopee · ✓ Grátis<\/div>/);
  assert.match(html, /\.seals \{ white-space: nowrap/);
  // Grade logo depois da busca/filtro, com título de loja.
  assert.match(html, /Ofertas para comprar agora/);
  assert.ok(html.indexOf('id="search"') < html.indexOf('class="grid"'));
  assert.ok(html.indexOf('class="seals"') < html.indexOf('id="search"'));
  // Sem barra fixa no rodapé (removida a pedido de Fábio).
  assert.doesNotMatch(html, /sticky-cta|position: fixed/);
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
  const result = await generateVitrinePage({
    statePath,
    outDir,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'image/jpeg' },
      arrayBuffer: async () => new Uint8Array([255, 216, 255]).buffer,
    }),
  });
  assert.equal(result.offers, 2);
  assert.ok(existsSync(result.pagePath));
  const html = readFileSync(result.pagePath, 'utf-8');
  assert.ok(html.indexOf('Produto novo') < html.indexOf('Produto antigo'));
});

test('prova social só com nota >= 4,9 E >= 1.000 vendidos (regra do Telegram)', () => {
  // Casos reais do print de Fábio (2026-12-14): 4,7/136 e 4,5/172 não aparecem.
  const fraca1 = makeOffer({ itemId: 'f1', title: 'Organizador Bolsas Acrílico Multiuso', rating: 4.7, sold: 136 });
  const fraca2 = makeOffer({ itemId: 'f2', title: 'Máscara de Dormir Cetim', rating: 4.5, sold: 5000 });
  const poucaVenda = makeOffer({ itemId: 'f3', title: 'Creatina Cápsulas Academia', rating: 4.9, sold: 71 });
  const forte = makeOffer({ itemId: 'f4', title: 'Air Fryer Philco 11L', rating: 5, sold: 15389 });
  assert.equal(strongSocialProof(fraca1), false);
  assert.equal(strongSocialProof(fraca2), false);
  assert.equal(strongSocialProof(poucaVenda), false);
  assert.equal(strongSocialProof(forte), true);
  const html = renderVitrinePage([fraca1, fraca2, poucaVenda, forte]);
  assert.doesNotMatch(html, /⭐ 4,7|⭐ 4,5|⭐ 4,9/);
  assert.doesNotMatch(html, /136 vendidos/);
  assert.doesNotMatch(html, /71 vendidos/);
  assert.match(html, /⭐ 5,0 · .* vendidos/);
  assert.equal((html.match(/class="social"/g) ?? []).length, 1);
});

test('dedup: produtos muito similares viram um só, fica o melhor', () => {
  // Títulos reais que apareceram lado a lado na vitrine (2026-12-14).
  const longo = makeOffer({
    itemId: 'org1',
    title: 'Organizador Bolsas Acrílico Multiuso 3 Divisorias Qualidade Premium Variedade De Cores Transparente Preto Branco',
    price: 49.89, discountPct: 38, rating: 4.7, sold: 136, score: 62,
  });
  const curto = makeOffer({
    itemId: 'org2',
    title: 'Organizador Bolsas Acrílico Transparente Multiuso 3 Divisórias',
    price: 35.49, discountPct: 53, rating: 4.5, sold: 172, score: 71,
  });
  const outro = makeOffer({ itemId: 'af1', title: 'Air Fryer Britânia 4,2L Dura Mais 1500W BFR38', score: 80 });
  const outro2 = makeOffer({ itemId: 'af2', title: 'Air Fryer Oven Philco 11L 8 Funções Visor 1800W PAF11B', score: 85 });
  const deduped = dedupeSimilarOffers([longo, curto, outro, outro2]);
  assert.equal(deduped.length, 3);
  // Fica o de melhor score (curto, 71), na posição da primeira ocorrência.
  assert.equal(deduped[0].itemId, 'org2');
  // Air fryers de marcas/modelos diferentes coexistem.
  assert.deepEqual(deduped.slice(1).map((o) => o.itemId), ['af1', 'af2']);
  const html = renderVitrinePage([longo, curto]);
  assert.equal((html.match(/class="card"/g) ?? []).length, 1);
  assert.match(html, /R\$\s?35,49/);
  assert.doesNotMatch(html, /R\$\s?49,89/);
});

test('extras: loadVitrineExtras valida entradas e ignora arquivo ausente/inválido', () => {
  const dir = makeTempDir();
  const path = join(dir, 'vitrine-extra.json');
  assert.deepEqual(loadVitrineExtras(path), []);
  writeFileSync(path, 'não é json');
  assert.deepEqual(loadVitrineExtras(path), []);
  writeFileSync(path, JSON.stringify({ itemId: '1' }));
  assert.deepEqual(loadVitrineExtras(path), []);
  writeFileSync(path, JSON.stringify([
    { itemId: '111', title: 'Produto Extra', affiliateUrl: 'https://s.shopee.com.br/extra', price: 10.5, category: 'beleza' },
    { itemId: '', title: 'Sem item', affiliateUrl: 'https://s.shopee.com.br/x', price: 10 },
    { itemId: '222', title: 'Sem preço', affiliateUrl: 'https://s.shopee.com.br/y', price: 0 },
    { itemId: '333', title: 'Link inválido', affiliateUrl: 'javascript:alert(1)', price: 10 },
  ]));
  const extras = loadVitrineExtras(path);
  assert.equal(extras.length, 1);
  assert.equal(extras[0].itemId, '111');
  assert.equal(extras[0].affiliateUrl, 'https://s.shopee.com.br/extra');
  assert.equal(extras[0].price, 10.5);
  assert.equal(extras[0].category, 'beleza');
});

test('extras: mergeVitrineExtras põe extras no topo e o extra sobrescreve o postado de mesmo itemId', () => {
  const posted = [makeOffer({ itemId: '900', title: 'Produto do robô' })];
  const extras = [
    makeOffer({ itemId: '900', title: 'Extra do mesmo item', affiliateUrl: 'https://s.shopee.com.br/CADEIAPROPRIA' }),
    makeOffer({ itemId: '901', title: 'Produto de fora' }),
  ];
  const merged = mergeVitrineExtras(posted, extras);
  assert.deepEqual(merged.map((o) => o.itemId), ['900', '901']);
  // Quem fica do item 900 é o EXTRA (link próprio), não o postado.
  assert.equal(merged[0].title, 'Extra do mesmo item');
  assert.equal(merged[0].affiliateUrl, 'https://s.shopee.com.br/CADEIAPROPRIA');
  assert.deepEqual(mergeVitrineExtras(posted, []), posted);
});

test('extras: página gerada traz o extra com o link PRÓPRIO (cadeia dele, sem troca pela de superfície)', async () => {
  const dir = makeTempDir();
  const state = emptyState();
  state.posted = {
    robo: {
      postedAt: '2026-12-13T10:00:00.000Z',
      price: 20,
      title: 'Produto do robô',
      category: 'casa',
      imageUrl: 'https://cf.shopee.com.br/file/b',
      affiliateUrl: 'https://s.shopee.com.br/robo',
      discountPct: 20,
      rating: 5,
      sold: 200,
    },
  };
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state));
  writeFileSync(join(dir, 'vitrine-extra.json'), JSON.stringify([
    {
      itemId: '777', title: 'Produto Clone XPTO', imageUrl: 'https://example.com/clone.jpg',
      price: 28.99, discountPct: 76, rating: 4.8, sold: 6848, category: 'beleza',
      affiliateUrl: 'https://s.shopee.com.br/CLONE', postedAt: '2026-12-31T02:41:00.000Z',
    },
  ]));
  const outDir = join(dir, 'vitrine');
  const result = await generateVitrinePage({
    statePath,
    outDir,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'image/jpeg' },
      arrayBuffer: async () => new Uint8Array([255, 216, 255]).buffer,
    }),
    surfaceClient: { generateShortLink: async () => 'https://s.shopee.com.br/SUPERFICIE' },
    surfaceCachePath: join(dir, 'surface-links.json'),
  });
  assert.equal(result.offers, 2);
  const html = readFileSync(result.pagePath, 'utf-8');
  assert.match(html, /Produto Clone XPTO/);
  // O link do extra é o curto dele + UTM de analytics da vitrine — a
  // marcação de superfície (SUPERFICIE) NÃO pode tomar o cartão dele.
  assert.match(html, /https:\/\/s\.shopee\.com\.br\/CLONE\?utm_source=instagram&amp;utm_medium=vitrine/);
  assert.ok(html.indexOf('Produto Clone XPTO') < html.indexOf('Produto do robô'));
});
