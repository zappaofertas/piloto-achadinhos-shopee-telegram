/**
 * Ciclo (runCycle): nunca inventa ofertas, revalidação de preço,
 * dedup, pausa após 3 falhas, intervalo entre posts, repost com
 * mensagem de queda, e o wiring do sender (resolveSender).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diversitySets, filterReason, isValidatedTitle, resolveSender, runCycle } from '../dist/run.js';
import { ShopeeApiError } from '../dist/shopee.js';
import { emptyState, loadState, saveState } from '../dist/state.js';
import {
  MockShopeeClient,
  makeMockSender,
  makeOffer,
  makeTempDir,
  noCredsConfig,
  setupPaths,
  spDate,
  testConfig,
} from './helpers.mjs';

const NOW = spDate(2026, 12, 10, 10, 0);
const DAY = 24 * 60 * 60 * 1000;
const silent = () => {};

test('validated_terms: termo genérico solto não valida produto errado', () => {
  const broche = 'Qimiaojun gatos sinceros broche de Anime';
  assert.equal(isValidatedTitle(broche, ['sincero']), false);
  assert.equal(isValidatedTitle(broche, ['gato sincero dedo meio', 'sincero']), false);
  assert.equal(isValidatedTitle('Fantasma sarcástico dedo do meio 3D', ['dedo do meio']), true);
});

test('diferencial (Fábio 21/12): batido sem novidade fora; não é regra de ticket/desconto', () => {
  const cfg = testConfig();
  // Panelas/air fryer genéricas: fora por falta de diferencial, não
  // pelo preço — o mesmo ticket com diferencial demonstrável passa.
  const panelas = makeOffer({ itemId: '58254432544', title: 'Jogo de Panelas Antiaderente', price: 177.99, discountPct: 23, rating: 4.8, sold: 2989 });
  assert.match(filterReason(panelas, cfg), /batido sem mecanismo novo/);
  const airFryer = makeOffer({ itemId: '58255909354', title: 'Fritadeira Air Fryer 3.6L Mondial', price: 219.9, discountPct: 27, rating: 4.9, sold: 1354 });
  assert.match(filterReason(airFryer, cfg), /batido sem mecanismo novo/);
  const caroDiferenciado = makeOffer({ itemId: '58255909355', title: 'Torneira Elétrica Visor Temperatura Giratória 360 Sensor', price: 219.9, discountPct: 27, rating: 4.9, sold: 1354 });
  assert.equal(filterReason(caroDiferenciado, cfg), null);
  const validado = makeOffer({ itemId: '58254432545', title: 'Jogo de Panelas Antiaderente', price: 177.99, discountPct: 23, rating: 4.8, sold: 2989, validated: true, validatedTier: 'outlier' });
  assert.equal(filterReason(validado, cfg), null);
  // Recente fiel: curadoria do perfil grande + reação substituem o uau.
  assert.equal(filterReason({ ...validado, validatedTier: 'recent' }, cfg), null);
  assert.match(filterReason({ ...validado, validated: false, validatedTier: 'adjacent' }, cfg), /batido sem mecanismo novo/);
});

function baseOpts(dir, extra = {}) {
  const paths = setupPaths(dir);
  return { ...paths, now: NOW, log: silent, ...extra };
}

test('sem credenciais Shopee e sem links manuais: fila vazia, nada postado, nada inventado', async () => {
  const dir = makeTempDir();
  const sender = makeMockSender();
  const result = await runCycle({
    ...baseOpts(dir),
    cfg: noCredsConfig(),
    sender,
  });
  assert.equal(result.found, 0);
  assert.equal(result.queued, 0);
  assert.equal(result.posted, 0);
  assert.equal(result.discarded, 0);
  assert.equal(sender.calls.length, 0);
  const state = loadState(join(dir, 'state.json'));
  assert.deepEqual(state.queue, []);
  assert.deepEqual(state.posted, {});
});

test('oferta manual com preço 0 NUNCA é postada sem revalidação (fica na fila)', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  // Filtros zerados para a oferta manual chegar à fila mesmo com preço 0.
  const cfg = noCredsConfig({
    MIN_PRICE_BRL: '0', MIN_DISCOUNT_PCT: '0', MIN_RATING: '0', MIN_SOLD: '0', MIN_SCORE: '0',
  });
  writeFileSync(paths.manualLinksPath, JSON.stringify({
    links: ['https://shopee.com.br/garrafa-termica-i.123.987654321'],
  }), 'utf-8');
  const sender = makeMockSender();
  const r1 = await runCycle({ ...paths, now: NOW, log: silent, cfg, sender });
  assert.equal(r1.found, 1);
  assert.equal(r1.queued, 1);
  assert.equal(r1.posted, 0);
  assert.equal(sender.calls.length, 0);
  // Segundo ciclo: continua na fila, continua sem postar, sem duplicar.
  const r2 = await runCycle({ ...paths, now: NOW, log: silent, cfg, sender });
  assert.equal(r2.queued, 0);
  assert.equal(r2.posted, 0);
  assert.equal(sender.calls.length, 0);
  assert.equal(loadState(paths.statePath).queue.length, 1);
});

test('revalidação descarta quando o preço SUBIU antes de postar', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const coletada = makeOffer({ itemId: '11', price: 50, originalPrice: 100, discountPct: 50 });
  const atual = makeOffer({ itemId: '11', price: 80, originalPrice: 100, discountPct: 20 });
  const client = new MockShopeeClient({
    search: [coletada],
    revalidate: new Map([['11', atual]]),
  });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.queued, 1);
  assert.equal(result.discarded, 1);
  assert.equal(result.posted, 0);
  assert.equal(sender.calls.length, 0);
  assert.equal(loadState(paths.statePath).queue.length, 0);
  assert.equal(loadState(paths.statePath).priceHistory['11'].at(-1).price, 80);
});

test('revalidação descarta quando o desconto SUMIU (preço igual, desconto 0)', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const coletada = makeOffer({ itemId: '12', price: 50, discountPct: 50 });
  const atual = makeOffer({ itemId: '12', price: 50, discountPct: 0 });
  const client = new MockShopeeClient({
    search: [coletada],
    revalidate: new Map([['12', atual]]),
  });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.discarded, 1);
  assert.equal(result.posted, 0);
  assert.equal(sender.calls.length, 0);
});

test('revalidação descarta quando o item SUMIU da API', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const client = new MockShopeeClient({
    search: [makeOffer({ itemId: '13' })],
    revalidate: new Map([['13', null]]),
  });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.discarded, 1);
  assert.equal(result.posted, 0);
  assert.equal(sender.calls.length, 0);
});

test('repost: queda >= 5% após >= 3 dias NÃO posta dentro da memória de 30 dias (regra 29, 2026-12-31)', async () => {
  // Até 2026-12-30 este caso postava (a elegibilidade de repost
  // dispensava itemId/título e os tetos de mecanismo eram só de
  // ritmo). A regra 29 do AGENTS.md (Fábio, 2026-12-31) encerrou
  // isso: mesmo itemId, mesmo mecanismo, dentro de 30 dias é
  // bloqueio duro — queda de preço nunca justifica repost.
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.posted['21'] = {
    postedAt: new Date(NOW.getTime() - 4 * DAY).toISOString(),
    price: 100,
    title: 'Torneira elétrica visor temperatura giratória 360',
  };
  saveState(state, paths.statePath);
  const oferta = makeOffer({ itemId: '21', title: 'Torneira elétrica visor temperatura giratória 360', price: 90, originalPrice: 100, discountPct: 10 });
  oferta.originalPrice = 150;
  oferta.discountPct = 40;
  const client = new MockShopeeClient({ search: [oferta] });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.posted, 0);
  assert.equal(sender.calls.length, 0);
  assert.equal(loadState(paths.statePath).posted['21'].price, 100);
});

test('repost: queda >= 5% posta DEPOIS da memória de 30 dias, com priceDropFrom = preço anterior real', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.posted['21'] = {
    postedAt: new Date(NOW.getTime() - 31 * DAY).toISOString(),
    price: 100,
    title: 'Torneira elétrica visor temperatura giratória 360',
  };
  saveState(state, paths.statePath);
  const oferta = makeOffer({ itemId: '21', title: 'Torneira elétrica visor temperatura giratória 360', price: 90, originalPrice: 100, discountPct: 10 });
  // O repost precisa passar no filtro com folga; usa preço original
  // maior para manter o desconto bem acima do piso (10% desde 2026-12-24).
  oferta.originalPrice = 150;
  oferta.discountPct = 40;
  const client = new MockShopeeClient({ search: [oferta] });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.posted, 1);
  assert.equal(sender.calls.length, 1);
  assert.equal(sender.calls[0].opts?.priceDropFrom, 100);
  assert.equal(loadState(paths.statePath).posted['21'].price, 90);
});

test('dedup por itemId: postado há 1 dia não volta para a fila', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.posted['31'] = { postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(), price: 50, title: 'Garrafa' };
  saveState(state, paths.statePath);
  const client = new MockShopeeClient({ search: [makeOffer({ itemId: '31', price: 50 })] });
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender() });
  assert.ok(result.filtered >= 1); // abastecimento gira keywords; mock devolve a mesma oferta
  assert.equal(result.queued, 0);
  assert.equal(result.posted, 0);
});

test('dedup por título vale contra POSTS ANTIGOS (não só contra a fila viva)', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.posted['32'] = {
    postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(),
    price: 50,
    title: 'Garrafa térmica inox 1 litro preta',
  };
  saveState(state, paths.statePath);
  // Outro itemId, título quase idêntico (similaridade 1,0 após normalização).
  const client = new MockShopeeClient({
    search: [makeOffer({ itemId: '33', title: 'Garrafa termica inox 1 litro preta' })],
  });
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender() });
  assert.ok(result.filtered >= 1); // abastecimento gira keywords; mock devolve a mesma oferta
  assert.equal(result.queued, 0);
  assert.equal(result.posted, 0);
});

test('3 falhas seguidas na busca pausam o piloto; ciclo pausado não busca mais', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const client = new MockShopeeClient({ failSearch: new ShopeeApiError('Shopee Open API erro GraphQL: error [10020]: auth', 400) });
  const alerts = [];
  const alertSender = async (adminId, text) => alerts.push({ adminId, text });
  for (let i = 1; i <= 3; i++) {
    const r = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender(), alertSender });
    assert.equal(r.failures, i);
    if (i < 3) assert.equal(r.paused, false);
  }
  assert.equal(loadState(paths.statePath).paused, true);
  // Alerta de pausa automática: 1 aviso por admin (111,222), só na transição.
  assert.equal(alerts.length, 2);
  assert.deepEqual(alerts.map((a) => a.adminId), ['111', '222']);
  assert.match(alerts[0].text, /PAUSOU sozinho/);
  const callsBefore = client.searchCalls.length;
  const r4 = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender() });
  assert.equal(r4.paused, true);
  assert.equal(client.searchCalls.length, callsBefore, 'ciclo pausado não busca');
});

test('intervalo: após um post, o ciclo seguinte (10 min depois) não posta; após o intervalo, posta', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const client = new MockShopeeClient({
    search: [makeOffer({ itemId: '41', score: 0 }), makeOffer({ itemId: '42', title: 'Massageador elétrico cervical recarregável', score: 0 })],
  });
  const sender = makeMockSender();
  const cfg = testConfig();
  const t0 = spDate(2026, 12, 10, 10, 0);
  const r1 = await runCycle({ ...paths, now: t0, log: silent, cfg, client, sender });
  assert.equal(r1.posted, 1);
  const nextPostAfter = new Date(loadState(paths.statePath).nextPostAfter);
  const intervaloMin = (nextPostAfter.getTime() - t0.getTime()) / 60000;
  assert.ok(intervaloMin >= 25 && intervaloMin <= 45, `intervalo sorteado ${intervaloMin} min fora de 25–45`);

  const t1 = new Date(t0.getTime() + 10 * 60 * 1000);
  const r2 = await runCycle({ ...paths, now: t1, log: silent, cfg, client, sender });
  assert.equal(r2.posted, 0, 'dentro do intervalo não pode postar');
  assert.equal(sender.calls.length, 1);

  const t2 = new Date(nextPostAfter.getTime() + 60 * 1000);
  const r3 = await runCycle({ ...paths, now: t2, log: silent, cfg, client, sender });
  assert.equal(r3.posted, 1, 'após o intervalo pode postar de novo');
  assert.equal(sender.calls.length, 2);
});

test('teto diário: com 20 posts no dia, o ciclo enfileira mas NÃO posta', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.postsToday = { date: '2026-12-10', count: 20 };
  saveState(state, paths.statePath);
  const client = new MockShopeeClient({ search: [makeOffer({ itemId: '51' })] });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.posted, 0);
  assert.equal(result.queued, 1, 'a coleta continua, só a postagem trava no teto');
  assert.equal(sender.calls.length, 0);
  assert.equal(loadState(paths.statePath).postsToday.count, 20);
});

test('resolveSender: só devolve sender com postagem ligada, sem dry-run, token e chat', () => {
  assert.equal(typeof resolveSender(testConfig()), 'function');
  assert.equal(resolveSender(testConfig({ DRY_RUN: 'true' })), undefined);
  assert.equal(resolveSender(testConfig({ POSTING_ENABLED: 'false' })), undefined);
  assert.equal(resolveSender(testConfig({ TELEGRAM_BOT_TOKEN: '' })), undefined);
  assert.equal(resolveSender(testConfig({ TELEGRAM_CHAT_ID: '' })), undefined);
  assert.equal(resolveSender(testConfig(), true), undefined, 'override --dry-run bloqueia');
  assert.equal(typeof resolveSender(testConfig({ DRY_RUN: 'true' }), false), 'function');
});

test('pickKeyword roda por hora: mesma keyword travada era o bug de 2026-12-10', async () => {
  const { pickKeyword } = await import('../dist/run.js');
  const kws = ['a', 'b', 'c', 'd', 'e'];
  const base = new Date(Date.UTC(2026, 11, 10, 12, 0, 0));
  // Sem estado persistido (0 posts), a keyword muda com a hora.
  const h12 = pickKeyword(kws, 0, base);
  const h13 = pickKeyword(kws, 0, new Date(Date.UTC(2026, 11, 10, 13, 0, 0)));
  assert.notEqual(h12, h13, 'a keyword tem que mudar de uma hora para outra');
  // Determinístico e dentro da lista.
  assert.equal(pickKeyword(kws, 0, base), h12);
  assert.ok(kws.includes(h12));
  assert.equal(pickKeyword([], 0, base), 'achadinhos');
});

test('dedup no MESMO lote: dois títulos idênticos na mesma busca — só 1 entra na fila', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const titulo = 'Luminária LED sensor presença recarregável jardim solar';
  const a = makeOffer({ itemId: '41', title: titulo });
  const b = makeOffer({ itemId: '42', title: titulo });
  const c = makeOffer({ itemId: '43', title: 'Descascador elétrico automático de legumes' });
  const client = new MockShopeeClient({ search: [a, b, c] });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  // 2 entram na fila (o duplicado é filtrado); 1 é postado no ciclo.
  assert.equal(result.queued, 2);
  assert.ok(result.filtered >= 1); // abastecimento gira keywords
  assert.equal(result.posted, 1);
  assert.equal(loadState(paths.statePath).queue.length, 1);
});

test('diversidade: fila curta com no máximo 1 oferta do mesmo mecanismo', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  // Títulos bem distintos: com a regra anti-repetição enrijecida
  // (2026-12-14), "Fone modelo N bluetooth sem fio" seria o mesmo
  // produto e cairia no dedup antes da diversidade.
  const fones = [
    makeOffer({ itemId: '51', title: 'Fone intra-auricular esportivo corrida sensor led sem fio', category: 'fone de ouvido', keyword: 'fone de ouvido' }),
    makeOffer({ itemId: '52', title: 'Fone over-ear estúdio gamer rgb sem fio', category: 'fone de ouvido', keyword: 'fone de ouvido' }),
    makeOffer({ itemId: '53', title: 'Fone earbuds gamer latência baixa led destacável', category: 'fone de ouvido', keyword: 'fone de ouvido' }),
  ];
  const client = new MockShopeeClient({ search: fones });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.queued, 0);
  assert.ok(result.filtered >= 1); // fone batido sem mecanismo novo não entra por adjetivo
  assert.equal(result.posted, 0);
});

test('diversidade: categoria com 2 posts hoje não posta mais hoje; outra categoria sai', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  const umaHoraAtras = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
  state.posted['61'] = { postedAt: umaHoraAtras, price: 50, title: 'Fone A', category: 'fone de ouvido' };
  state.posted['62'] = { postedAt: umaHoraAtras, price: 40, title: 'Fone B', category: 'fone de ouvido' };
  const fone = makeOffer({ itemId: '63', title: 'Fone C bluetooth', category: 'fone de ouvido', keyword: 'fone de ouvido', score: 90, validated: true, validatedTier: 'outlier' }); // outlier em teto fica segurado
  // Auditoria 2026-12-30: mochila genérica virou commodity bloqueada;
  // o produto neutro deste teste de diversidade é a mala de viagem.
  const mochila = makeOffer({ itemId: '64', title: 'Mala de viagem dobrável impermeável', category: 'mala viagem', keyword: 'mala viagem', score: 70 });
  state.queue = [fone, mochila];
  saveState(state, paths.statePath);
  const client = new MockShopeeClient({
    search: [],
    revalidate: new Map([['63', fone], ['64', mochila]]),
  });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.posted, 1);
  assert.equal(sender.calls.length, 1);
  assert.equal(sender.calls[0].offer.itemId, '64'); // a mala, não o fone
  assert.deepEqual(loadState(paths.statePath).queue.map((o) => o.itemId), ['63']);
});

test('diversitySets: bloqueia mecanismo com 1 post hoje; evita a do último post', () => {
  const state = emptyState();
  const umaHoraAtras = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
  const ontem = new Date(NOW.getTime() - 26 * 60 * 60 * 1000).toISOString();
  state.posted['71'] = { postedAt: umaHoraAtras, price: 50, title: 'Fone A', category: 'fone de ouvido' };
  state.posted['72'] = { postedAt: umaHoraAtras, price: 40, title: 'Fone B', category: 'fone de ouvido' };
  state.posted['73'] = { postedAt: ontem, price: 30, title: 'Mochila X', category: 'mochila' };
  const { blockedCategories, avoidCategories } = diversitySets(state, NOW);
  assert.deepEqual([...blockedCategories], ['fone']);
  assert.deepEqual([...avoidCategories], ['fone']);
});


test('abastecimento: keyword sem oferta aprovada gira para a próxima no mesmo ciclo', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir, ['beleza', 'mochila', 'cozinha']);
  const oferta = makeOffer({ itemId: '901', title: 'Mala de viagem dobrável grande', category: 'mala viagem', keyword: 'mala viagem' });
  const client = new MockShopeeClient({ search: [oferta], revalidate: new Map([['901', oferta]]) });
  const orig = client.searchOffers.bind(client);
  let calls = 0;
  client.searchOffers = async (kw, page, limit) => { calls += 1; if (calls === 1) { client.searchCalls.push({ keyword: kw, page, limit }); return []; } return orig(kw, page, limit); };
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.ok(client.searchCalls.length > 1, 'tentou mais de uma keyword');
  assert.equal(result.posted, 1);
});

test('erro transitório [10000] da Shopee não pausa o robô', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const client = new MockShopeeClient({ failSearch: new Error('Shopee Open API erro GraphQL: error [10000]: System Error') });
  for (let i = 0; i < 3; i++) {
    const r = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender() });
    assert.equal(r.paused, false);
    assert.equal(r.failures, 0);
  }
});

test('trava anti-duplicata: ciclo concorrente postou o mesmo item — pré-envio relê estado e descarta', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const oferta = makeOffer({ itemId: '777', title: 'Mixer elétrico portátil USB recarregável' });
  const client = new MockShopeeClient({ search: [oferta], revalidate: new Map([['777', oferta]]) });
  const origGet = client.getOffer.bind(client);
  client.getOffer = async (id, kw) => {
    // Simula outro ciclo postando o mesmo item e gravando o estado
    // enquanto este ciclo revalida.
    const st = loadState(paths.statePath);
    st.posted['777'] = { postedAt: NOW.toISOString(), price: 49.9, title: oferta.title, category: 'achadinhos' };
    saveState(st, paths.statePath);
    return origGet(id, kw);
  };
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(sender.calls.length, 0, 'não duplicou no canal');
  assert.equal(result.posted, 0);
});
