/**
 * Links por superfície com a cadeia de Sub IDs (auditoria 2026-12-30).
 * Tudo mock: nenhuma rede, nenhum segredo real.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildSubIdChain,
  slugChainPart,
  subIdsForPosted,
} from '../dist/chain.js';
import {
  applySurfaceLinks,
  emptySurfaceLinkCache,
  loadSurfaceLinkCache,
  resolveSurfaceLinks,
  saveSurfaceLinkCache,
  surfaceLinksForState,
} from '../dist/surface-links.js';
import { makeTempDir } from './helpers.mjs';

const rec = (over = {}) => ({
  postedAt: '2026-12-29T12:00:00.000Z',
  price: 50,
  title: 'Produto',
  affiliateUrl: 'https://s.shopee.com.br/ORIGEM1',
  ...over,
});

test('slugChainPart: só [a-z0-9] concatenado — hífen é rejeitado pela Shopee (erro 11001)', () => {
  assert.equal(slugChainPart('@Achadinhos_Imperr'), 'achadinhosimperr');
  assert.equal(slugChainPart('core'), 'core');
  assert.equal(slugChainPart('barraca-praia-automatica'), 'barracapraiaautomatica');
  assert.equal(slugChainPart('Câmera de Bocal'), 'cameradebocal');
  assert.equal(slugChainPart('a'.repeat(60)).length, 40);
});

test('buildSubIdChain monta zappa|canal|mecanismo|fonte', () => {
  assert.deepEqual(buildSubIdChain('vitrine', 'caneca', '@EmagrecerPermanente'), [
    'zappa',
    'vitrine',
    'caneca',
    'emagrecerpermanente',
  ]);
});

test('subIdsForPosted reaproveita mecanismo/fonte da cadeia do post quando ela existe', () => {
  const r = rec({ subIds: ['zappa', 'telegram', 'caneca', 'emagrecerpermanente'], mechanism: 'outro' });
  assert.deepEqual(subIdsForPosted('whatsapp', r), ['zappa', 'whatsapp', 'caneca', 'emagrecerpermanente']);
});

test('subIdsForPosted sem cadeia do post usa mecanismo e referenceProfile do snapshot', () => {
  const r = rec({ mechanism: 'camera-bocal', referenceProfile: '@VanessaDantask' });
  assert.deepEqual(subIdsForPosted('vitrine', r), ['zappa', 'vitrine', 'camerabocal', 'vanessadantask']);
});

test('subIdsForPosted sem nada cai para mecanismo oferta e fonte core', () => {
  assert.deepEqual(subIdsForPosted('vitrine', rec()), ['zappa', 'vitrine', 'oferta', 'core']);
});

test('resolveSurfaceLinks: cache hit não chama a geração', async () => {
  const cache = emptySurfaceLinkCache();
  cache.links['111'] = { vitrine: 'https://s.shopee.com.br/CACHE1' };
  let calls = 0;
  const { links, generated, changed } = await resolveSurfaceLinks({
    targets: [{ itemId: '111', record: rec() }],
    canal: 'vitrine',
    cache,
    generate: async () => { calls++; return 'https://s.shopee.com.br/NOVO1'; },
  });
  assert.equal(calls, 0);
  assert.equal(generated, 0);
  assert.equal(changed, false);
  assert.equal(links.get('111'), 'https://s.shopee.com.br/CACHE1');
});

test('resolveSurfaceLinks: gera com a cadeia da superfície e grava no cache', async () => {
  const cache = emptySurfaceLinkCache();
  const seen = [];
  const { links, generated, changed } = await resolveSurfaceLinks({
    targets: [{ itemId: '222', record: rec({ mechanism: 'led', referenceProfile: '@wheelzglow.club' }) }],
    canal: 'whatsapp',
    cache,
    generate: async (origin, subIds) => { seen.push([origin, subIds]); return 'https://s.shopee.com.br/NOVO2'; },
  });
  assert.equal(generated, 1);
  assert.equal(changed, true);
  assert.equal(links.get('222'), 'https://s.shopee.com.br/NOVO2');
  assert.equal(cache.links['222'].whatsapp, 'https://s.shopee.com.br/NOVO2');
  assert.deepEqual(seen[0][1], ['zappa', 'whatsapp', 'led', 'wheelzglowclub']);
  assert.equal(seen[0][0], 'https://s.shopee.com.br/ORIGEM1');
});

test('resolveSurfaceLinks: teto por execução respeitado, mais novos primeiro', async () => {
  const cache = emptySurfaceLinkCache();
  const targets = [
    { itemId: 'velho', record: rec({ postedAt: '2026-12-20T12:00:00.000Z' }) },
    { itemId: 'novo', record: rec({ postedAt: '2026-12-29T12:00:00.000Z' }) },
    { itemId: 'medio', record: rec({ postedAt: '2026-12-25T12:00:00.000Z' }) },
  ];
  const { links, generated } = await resolveSurfaceLinks({
    targets,
    canal: 'vitrine',
    cache,
    maxNew: 2,
    generate: async () => 'https://s.shopee.com.br/GERADO',
  });
  assert.equal(generated, 2);
  assert.ok(links.has('novo') && links.has('medio'));
  assert.ok(!links.has('velho'), 'o mais antigo espera o próximo ciclo');
});

test('resolveSurfaceLinks: falha da geração não grava cache nem derruba os demais', async () => {
  const cache = emptySurfaceLinkCache();
  const targets = [
    { itemId: 'falha', record: rec({ postedAt: '2026-12-29T12:00:00.000Z' }) },
    { itemId: 'ok', record: rec({ postedAt: '2026-12-28T12:00:00.000Z' }) },
  ];
  let n = 0;
  const { links, generated } = await resolveSurfaceLinks({
    targets,
    canal: 'vitrine',
    cache,
    generate: async () => { n++; if (n === 1) throw new Error('API fora'); return 'https://s.shopee.com.br/OK1'; },
  });
  assert.equal(generated, 1);
  assert.equal(links.get('ok'), 'https://s.shopee.com.br/OK1');
  assert.ok(!links.has('falha'));
  assert.equal(cache.links['falha'], undefined);
});

test('resolveSurfaceLinks: geração devolvendo a própria origem não conta como link novo e conta como falha', async () => {
  const cache = emptySurfaceLinkCache();
  const { links, generated, changed, failed } = await resolveSurfaceLinks({
    targets: [{ itemId: '333', record: rec() }],
    canal: 'vitrine',
    cache,
    generate: async (origin) => origin,
  });
  assert.equal(generated, 0);
  assert.equal(failed, 1);
  assert.equal(changed, false);
  assert.ok(!links.has('333'));
});

test('cache: salva e relê; arquivo corrompido vira cache vazio', () => {
  const dir = makeTempDir();
  const path = join(dir, 'surface-links.json');
  const cache = emptySurfaceLinkCache();
  cache.links['1'] = { vitrine: 'https://s.shopee.com.br/X' };
  saveSurfaceLinkCache(cache, path);
  assert.ok(existsSync(path));
  assert.deepEqual(loadSurfaceLinkCache(path).links['1'], { vitrine: 'https://s.shopee.com.br/X' });
  const bad = join(dir, 'bad.json');
  saveSurfaceLinkCache({ version: 1, links: {} }, bad);
  // corrompe na mão
  writeFileSync(bad, '{oops', 'utf-8');
  assert.deepEqual(loadSurfaceLinkCache(bad), emptySurfaceLinkCache());
  assert.deepEqual(loadSurfaceLinkCache(join(dir, 'nao-existe.json')), emptySurfaceLinkCache());
});

test('surfaceLinksForState sem cliente: devolve só cache, sem gerar', async () => {
  const dir = makeTempDir();
  const cachePath = join(dir, 'surface-links.json');
  const cache = emptySurfaceLinkCache();
  cache.links['9'] = { vitrine: 'https://s.shopee.com.br/C9' };
  saveSurfaceLinkCache(cache, cachePath);
  const state = { posted: { '9': rec(), '10': rec() } };
  const { links, generated } = await surfaceLinksForState({
    state,
    canal: 'vitrine',
    itemIds: ['9', '10'],
    cachePath,
    client: undefined,
    // sem credenciais no ambiente de teste, nenhum cliente real é criado
  });
  assert.equal(generated, 0);
  assert.equal(links.get('9'), 'https://s.shopee.com.br/C9');
  assert.ok(!links.has('10'));
  assert.ok(readFileSync(cachePath, 'utf-8').includes('C9'));
});

test('integração vitrine: cartão usa o link da superfície com a cadeia zappa|vitrine', async () => {
  const { emptyState } = await import('../dist/state.js');
  const { generateVitrinePage } = await import('../dist/vitrine-page.js');
  const dir = makeTempDir();
  const state = emptyState();
  state.posted = {
    '4242': {
      postedAt: '2026-12-29T10:00:00.000Z',
      price: 20,
      title: 'Produto da vitrine',
      category: 'casa',
      mechanism: 'caneca',
      referenceProfile: '@emagrecerpermanente',
      imageUrl: 'https://cf.shopee.com.br/file/b',
      affiliateUrl: 'https://s.shopee.com.br/POSTLINK',
      discountPct: 20,
      rating: 5,
      sold: 200,
    },
  };
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state));
  const seen = [];
  const result = await generateVitrinePage({
    statePath,
    outDir: join(dir, 'vitrine'),
    surfaceCachePath: join(dir, 'surface-links.json'),
    surfaceClient: {
      generateShortLink: async (url, keyword, subIds) => {
        seen.push([url, subIds]);
        return 'https://s.shopee.com.br/VITRINE1';
      },
    },
    fetchFn: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'image/jpeg' },
      arrayBuffer: async () => new Uint8Array([255, 216, 255]).buffer,
    }),
  });
  const html = readFileSync(result.pagePath, 'utf-8');
  assert.ok(html.includes('https://s.shopee.com.br/VITRINE1'), 'cartão aponta para o link da vitrine');
  assert.ok(!html.includes('https://s.shopee.com.br/POSTLINK'), 'link do post não vaza para o cartão');
  assert.deepEqual(seen[0][1], ['zappa', 'vitrine', 'caneca', 'emagrecerpermanente']);
  const cache = JSON.parse(readFileSync(join(dir, 'surface-links.json'), 'utf-8'));
  assert.equal(cache.links['4242'].vitrine, 'https://s.shopee.com.br/VITRINE1');
});

test('integração pacotes: pacote usa o link da superfície com a cadeia zappa|whatsapp', async () => {
  const { emptyState } = await import('../dist/state.js');
  const { generatePacksPage } = await import('../dist/whatsapp-page.js');
  const dir = makeTempDir();
  const state = emptyState();
  state.posted = {
    '777': {
      postedAt: '2026-12-29T10:00:00.000Z',
      price: 20,
      title: 'Produto do pacote',
      category: 'casa',
      mechanism: 'led',
      imageUrl: 'https://cf.shopee.com.br/file/c',
      affiliateUrl: 'https://s.shopee.com.br/POSTLINK2',
      discountPct: 20,
      rating: 5,
      sold: 200,
    },
  };
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state));
  const seen = [];
  const result = await generatePacksPage({
    statePath,
    outDir: join(dir, 'pacotes'),
    surfaceCachePath: join(dir, 'surface-links.json'),
    surfaceClient: {
      generateShortLink: async (url, keyword, subIds) => {
        seen.push([url, subIds]);
        return 'https://s.shopee.com.br/ZAPZAP1';
      },
    },
    fetchFn: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'image/jpeg' },
      arrayBuffer: async () => new Uint8Array([255, 216, 255]).buffer,
    }),
  });
  const html = readFileSync(result.pagePath, 'utf-8');
  assert.ok(html.includes('https://s.shopee.com.br/ZAPZAP1'), 'pacote aponta para o link do whatsapp');
  assert.ok(!html.includes('https://s.shopee.com.br/POSTLINK2'), 'link do post não vaza para o pacote');
  assert.deepEqual(seen[0][1], ['zappa', 'whatsapp', 'led', 'core']);
});

test('applySurfaceLinks troca affiliateUrl e limpa shortUrl só onde há link', () => {
  const offers = [
    { itemId: '1', affiliateUrl: 'https://s.shopee.com.br/A', shortUrl: 'https://s.shopee.com.br/A' },
    { itemId: '2', affiliateUrl: 'https://s.shopee.com.br/B', shortUrl: 'https://s.shopee.com.br/B' },
  ];
  const applied = applySurfaceLinks(offers, new Map([['1', 'https://s.shopee.com.br/SURF']]));
  assert.equal(applied, 1);
  assert.equal(offers[0].affiliateUrl, 'https://s.shopee.com.br/SURF');
  assert.equal(offers[0].shortUrl, '');
  assert.equal(offers[1].affiliateUrl, 'https://s.shopee.com.br/B');
});

test('surfaceLinksForState: cliente com generateShortLinkStrict tem o erro real logado e nada é gravado', async () => {
  const dir = makeTempDir();
  const cachePath = join(dir, 'surface-links.json');
  const logs = [];
  const result = await surfaceLinksForState({
    state: { posted: { '900': rec() } },
    canal: 'vitrine',
    itemIds: ['900'],
    cachePath,
    client: {
      generateShortLink: async (url) => url,
      generateShortLinkStrict: async () => {
        throw new Error('Shopee Open API erro GraphQL: error [10000]: System Error');
      },
    },
    log: (m) => logs.push(m),
  });
  assert.equal(result.generated, 0);
  assert.equal(result.failed, 1);
  assert.ok(logs.some((l) => l.includes('10000')), 'o erro real da API aparece no log');
  assert.ok(!existsSync(cachePath), 'nada é gravado quando a geração falha');
});

test('resolveSurfaceLinks: teto de tentativas limita chamadas numa janela de erro', async () => {
  let calls = 0;
  const targets = Array.from({ length: 10 }, (_, i) => ({ itemId: String(1000 + i), record: rec() }));
  const { generated, failed } = await resolveSurfaceLinks({
    targets,
    canal: 'vitrine',
    cache: emptySurfaceLinkCache(),
    maxNew: 2,
    generate: async (origin) => {
      calls++;
      return origin;
    },
  });
  assert.equal(generated, 0);
  assert.equal(failed, 4, 'teto de tentativas = 2× maxNew');
  assert.equal(calls, 4);
});
