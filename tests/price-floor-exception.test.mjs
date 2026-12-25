/**
 * EXCEÇÃO DE PISO DE PREÇO SÓ DO LED DE TUBO (Fábio, 2026-12-25 18:52 —
 * "Fazer exceção de piso só para este item"):
 * a entrada do inbox led-valvula-tubo-neon-2026-12-25 (productKey
 * led-valvula-tubo) é a carona do vídeo de 9,9M de plays do
 * @wheelzglow.club; os anúncios fiéis do tubo custam R$ 9,70–10,80,
 * abaixo do piso geral de R$ 15 (MIN_PRICE_BRL), e o portão de preço
 * de filterReason cortaria a entrada. A exceção reduz SÓ o piso
 * desta entrada para R$ 9, amarrada a id da entrada + productKey +
 * mecanismo 'led' — todos os outros portões continuam valendo e
 * nenhum outro produto/entrada herda o piso menor.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  effectiveMinPrice,
  filterReason,
  priceFloorExceptionApplies,
  PRICE_FLOOR_EXCEPTION_MIN_PRICE_BRL,
} from '../dist/run.js';
import { inboxEntryToConfig } from '../dist/inbox.js';
import { makeOffer, testConfig } from './helpers.mjs';

const TITULO_TUBO = 'Kit 2 Lâmpadas Led Para Roda Válvula Bico Pneu Bicicleta Moto Carro Caminhão Neon Colorido';
const ENTRADA_TUBO = {
  id: 'led-valvula-tubo-neon-2026-12-25',
  status: 'pending',
  searchKeyword: 'lampadas led para roda valvula bico pneu',
  terms: ['lâmpadas led', 'lampada led', 'bico pneu', 'neon colorido', 'led para roda'],
  tier: 'outlier',
  form: true,
  mechanism: true,
  imageDescription: true,
  productKey: 'led-valvula-tubo',
};
// Outra entrada de LED (o cap curto facetado do anúncio antigo):
// mesmo mecanismo 'led', id e productKey diferentes — NÃO herda.
const ENTRADA_OUTRO_LED = {
  id: 'led-valvula-curto-facetado-2026-12-25',
  status: 'pending',
  searchKeyword: 'lampada led valvula pneu',
  terms: ['lampada led', 'valvula pneu'],
  tier: 'outlier',
  form: true,
  mechanism: true,
  imageDescription: true,
  productKey: 'led-valvula-curto',
};

function ofertaTubo(overrides = {}) {
  return makeOffer({
    itemId: '20000002661',
    title: TITULO_TUBO,
    keyword: ENTRADA_TUBO.searchKeyword,
    price: 10,
    originalPrice: 21.6,
    discountPct: 50,
    rating: 4.7,
    sold: 2661,
    validatedEntryId: ENTRADA_TUBO.id,
    validatedProductKey: ENTRADA_TUBO.productKey,
    ...overrides,
  });
}

test('entrada do inbox carrega validatedEntryId para a config do ciclo', () => {
  const vcfg = inboxEntryToConfig(testConfig(), ENTRADA_TUBO);
  assert.equal(vcfg.validatedEntryId, ENTRADA_TUBO.id);
  assert.equal(vcfg.validatedProductKey, ENTRADA_TUBO.productKey);
  // Fora do inbox, o padrão é vazio (nenhuma exceção se aplica).
  assert.equal(testConfig().validatedEntryId, '');
});

test('(a) LED de tubo a R$ 10 passa no portão de preço (ciclo do inbox e revalidação)', () => {
  const vcfg = inboxEntryToConfig(testConfig(), ENTRADA_TUBO);
  const oferta = ofertaTubo();
  assert.equal(priceFloorExceptionApplies(oferta, vcfg), true);
  assert.equal(effectiveMinPrice(oferta, vcfg), PRICE_FLOOR_EXCEPTION_MIN_PRICE_BRL);
  // Nenhum motivo de filtro: preço aprovado e demais portões satisfeitos.
  assert.equal(filterReason(oferta, vcfg), null);
  // Revalidação da fila com a config BASE: o carimbo na oferta sustenta
  // a exceção (sem ele, a higiene da fila cortaria o item a R$ 15).
  assert.equal(filterReason(oferta, testConfig()), null);
});

test('(a2) exceção tem piso próprio: tubo a R$ 8,50 continua cortado, com piso R$ 9', () => {
  const vcfg = inboxEntryToConfig(testConfig(), ENTRADA_TUBO);
  assert.match(filterReason(ofertaTubo({ price: 8.5 }), vcfg) ?? '', /preço R\$ 8\.50 fora da faixa R\$ 9–R\$ 1000/);
});

test('(b) produto qualquer a R$ 10 continua cortado pelo piso geral de R$ 15', () => {
  const cfg = testConfig();
  const generica = makeOffer({ itemId: '20000000010', price: 10, originalPrice: 20, discountPct: 50 });
  assert.equal(priceFloorExceptionApplies(generica, cfg), false);
  assert.equal(effectiveMinPrice(generica, cfg), cfg.minPrice);
  assert.match(filterReason(generica, cfg) ?? '', /preço R\$ 10\.00 fora da faixa R\$ 15–R\$ 1000/);
  // Nem mesmo sob a config do ciclo do tubo um produto sem o carimbo
  // da entrada e sem os termos dela herda a exceção na fila: carimbo
  // de OUTRA procedência não basta (id/productKey precisam ser os dela).
  const vcfg = inboxEntryToConfig(testConfig(), ENTRADA_TUBO);
  const semCarimbo = ofertaTubo({ validatedEntryId: undefined, validatedProductKey: undefined });
  assert.equal(priceFloorExceptionApplies(semCarimbo, testConfig()), false);
  assert.match(filterReason(semCarimbo, testConfig()) ?? '', /fora da faixa R\$ 15–R\$ 1000/);
  assert.equal(priceFloorExceptionApplies(semCarimbo, vcfg), true); // no ciclo dela, a config amarra
});

test('(c) outra entrada de LED (cap curto) a R$ 10 NÃO herda a exceção', () => {
  const vcfgOutro = inboxEntryToConfig(testConfig(), ENTRADA_OUTRO_LED);
  const ofertaOutro = ofertaTubo({
    itemId: '20000007777',
    validatedEntryId: ENTRADA_OUTRO_LED.id,
    validatedProductKey: ENTRADA_OUTRO_LED.productKey,
  });
  // Mesmo mecanismo 'led', mesmo título: id + productKey diferentes bastam para não aplicar.
  assert.equal(priceFloorExceptionApplies(ofertaOutro, vcfgOutro), false);
  assert.equal(priceFloorExceptionApplies(ofertaOutro, testConfig()), false);
  assert.equal(effectiveMinPrice(ofertaOutro, vcfgOutro), vcfgOutro.minPrice);
  assert.match(filterReason(ofertaOutro, vcfgOutro) ?? '', /preço R\$ 10\.00 fora da faixa R\$ 15–R\$ 1000/);
  assert.match(filterReason(ofertaOutro, testConfig()) ?? '', /preço R\$ 10\.00 fora da faixa R\$ 15–R\$ 1000/);
  // E a config do ciclo do TUBO não salva a oferta carimbada da outra entrada.
  const vcfgTubo = inboxEntryToConfig(testConfig(), ENTRADA_TUBO);
  assert.equal(priceFloorExceptionApplies(ofertaOutro, vcfgTubo), false);
});
