/** Ajustes prioritários 2026-12-21: prova por dimensão. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { differentialOf, differentialReason, marginalQualityReason, scoreBreakdown, verifiedDiscount } from '../dist/scoring.js';
import { mechanismOf } from '../dist/dedup.js';
import { discoveryLaneOf, discoveryQuotaReason, enqueue, isQueueExpired, needsQueueRevalidation } from '../dist/queue.js';
import { occasionKeywordsForDate, validatedLimitReason } from '../dist/run.js';
import { emptyState, markPosted, recordMechanismResult } from '../dist/state.js';
import { makeOffer, spDate } from './helpers.mjs';

const NOW = spDate(2026, 12, 21, 14, 0);
const base = { price: 49.9, originalPrice: 99.9, discountPct: 50, sold: 1200, rating: 4.8, commission: 4.99, commissionRate: 10 };

test('score separado: cada sinal mexe só no seu componente', () => {
  const a = scoreBreakdown({ ...base, title: 'Descascador elétrico automático legumes' });
  const moreDiscount = scoreBreakdown({ ...base, title: 'Descascador elétrico automático legumes', price: 29.97, discountPct: 70 });
  assert.ok(moreDiscount.commercial > a.commercial);
  assert.equal(moreDiscount.proof, a.proof);
  const moreSold = scoreBreakdown({ ...base, title: 'Descascador elétrico automático legumes', sold: 9000 });
  assert.ok(moreSold.proof > a.proof);
  assert.equal(moreSold.commercial, a.commercial);
  const moreDesire = scoreBreakdown({ ...base, title: 'Descascador elétrico automático legumes pet presente' });
  assert.ok(moreDesire.desire > a.desire);
  assert.equal(moreDesire.proof, a.proof);
  assert.ok(a.desire <= 35 && a.proof <= 25 && a.commercial <= 25 && a.freshnessRisk <= 15);
});

test('diferencial: uma palavra não preenche duas categorias; batido por adjetivo fora', () => {
  const automatico = differentialOf({ title: 'Produto automático', ...base });
  assert.deepEqual(automatico.categories.filter(c => c !== 'comercial'), ['demonstracao']);
  for (const title of [
    'Travesseiro ortopédico magnético alívio coluna',
    'Escova elétrica infantil recarregável',
    'Mini aspirador sem fio automotivo usb',
    'Suporte magnético 360 celular carro',
    'Fone bluetooth gamer rgb sem fio',
  ]) assert.match(differentialReason({ title, ...base }), /batido sem mecanismo novo/, title);
  assert.equal(differentialReason({ title: 'Descascador elétrico automático legumes', ...base }), null);
});

test('desconto: incoerente não verifica; histórico confirma ou derruba', () => {
  assert.equal(verifiedDiscount({ price: 50, originalPrice: 50, discountPct: 50 }).pct, 37.5); // taxa oficial provisória, sem original verificado
  assert.equal(verifiedDiscount({ ...base }).verified, false);
  assert.equal(verifiedDiscount({ ...base, priceHistory: [99.9] }).verified, true);
  assert.equal(verifiedDiscount({ ...base, priceHistory: [49.9] }).pct, 0);
});

test('taxonomia completa e fila sem par de mecanismo', () => {
  assert.equal(mechanismOf({ title: 'Escova de dente elétrica infantil' }), 'escova-dental');
  assert.equal(mechanismOf({ title: 'Escova elétrica limpeza giratória' }), 'escova-limpeza');
  assert.equal(mechanismOf({ title: 'Telefone suporte magnético carro' }), 'suporte-celular');
  assert.equal(mechanismOf({ title: 'Travesseiro ortopédico' }), 'travesseiro');
  assert.equal(mechanismOf({ title: 'Guarda chuva cápsula' }), 'guarda-chuva');
  assert.equal(mechanismOf({ title: 'Descascador elétrico' }), 'descascador');
  assert.equal(mechanismOf({ title: 'Caneca termossensível' }), 'caneca');
  assert.equal(mechanismOf({ title: 'Tesoura 5 lâminas' }), 'tesoura');
  assert.equal(mechanismOf({ title: 'Drone câmera dobrável' }), 'drone');
  const q = enqueue([], [
    makeOffer({ itemId: '1', title: 'Mini aspirador sem fio A', score: 90 }),
    makeOffer({ itemId: '2', title: 'Aspirador portátil B', score: 80 }),
    makeOffer({ itemId: '3', title: 'Suporte celular carro A', score: 85 }),
    makeOffer({ itemId: '4', title: 'Telefone suporte magnético B', score: 75 }),
  ]);
  assert.deepEqual(q.map(o => o.itemId).sort(), ['1', '3']);
});

test('TTL: 48–72h revalida, acima de 72h expira', () => {
  const at = (h) => makeOffer({ firstSeenAt: new Date(NOW.getTime() - h * 3600000).toISOString() });
  assert.equal(needsQueueRevalidation(at(47), NOW), false);
  assert.equal(needsQueueRevalidation(at(49), NOW), true);
  assert.equal(isQueueExpired(at(71), NOW), false);
  assert.equal(isQueueExpired(at(73), NOW), true);
});

test('cota 70/20/10 e keywords de ocasião por calendário', () => {
  const occasion = makeOffer({ title: 'Presente aniversário engraçado humor', keyword: 'presente aniversario engracado' });
  assert.equal(discoveryLaneOf(occasion), 'occasion');
  assert.equal(discoveryQuotaReason(occasion, []), null);
  assert.match(discoveryQuotaReason(occasion, [{ discoveryLane: 'occasion' }]), /cota de descoberta occasion/);
  const validated = makeOffer({ validated: true, validatedTier: 'outlier', title: 'Produto validado' });
  assert.equal(discoveryLaneOf(validated), 'validated');
  assert.match(discoveryQuotaReason(validated, [{ discoveryLane: 'validated' }]), /cota de descoberta validated/);
  assert.ok(occasionKeywordsForDate(spDate(2026, 12, 21, 10, 0))[0].includes('ceia'));
  assert.ok(occasionKeywordsForDate(spDate(2026, 5, 10, 10, 0)).some(k => k.includes('caneca') || k.includes('projetor')));
});

test('validado em camadas: limite 4/dia, SEM teto de tema, adjacente comum', () => {
  const state = emptyState();
  state.posted['1'] = { postedAt: NOW.toISOString(), price: 50, title: 'Produto pet', category: 'pet', broadCategory: 'pet', discoveryLane: 'validated', validatedTier: 'outlier' };
  const sameTheme = makeOffer({ itemId: '2', title: 'Brinquedo pet interativo', validated: true, validatedTier: 'recent' });
  // Auditoria 2026-12-23: fim do teto 1/tema/dia — mesmo tema com
  // mecanismo diferente entra; o limite é 4 validadas/dia no total.
  assert.equal(validatedLimitReason(sameTheme, state, [], NOW), null);
  const adjacent = makeOffer({ itemId: '3', title: 'Jogo de panelas', validated: false, validatedTier: 'adjacent' });
  assert.equal(validatedLimitReason(adjacent, state, [], NOW), null);
  assert.match(differentialReason(adjacent), /batido/);
});

test('aprendizado: resultado por mecanismo registrado e calibra score', () => {
  const state = emptyState();
  const offer = makeOffer({ itemId: '9', title: 'Descascador elétrico automático legumes', discoveryLane: 'core' });
  markPosted(state, offer, NOW.toISOString());
  assert.equal(state.mechanismResults.descascador.posts, 1);
  recordMechanismResult(state, 'descascador', { clicks: 90, entries: 3, sales: 3, commission: 15 }, NOW.toISOString());
  state.mechanismResults.descascador.posts = 3;
  const learned = scoreBreakdown({ ...base, title: offer.title, mechanismResult: state.mechanismResults.descascador });
  assert.equal(learned.learning, 5);
});

import { classifyValidatedTier, CURATED_REFERENCE_PROFILES, validatedMomentum, MOMENTUM_THRESHOLDS } from '../dist/run.js';
import { loadConfig } from '../dist/config.js';
test('referência: fidelidade forma+mecanismo+imagem/descrição e evidência decidem camada', () => {
  const cfg = (o) => loadConfig({ VALIDATED_PRODUCT:'true', VALIDATED_TIER:'outlier', VALIDATED_PLAYS:'958866', VALIDATED_COMMENTS:'3619', VALIDATED_FORM:'true', VALIDATED_MECHANISM:'true', VALIDATED_IMAGE_DESCRIPTION:'true', ...o });
  assert.equal(classifyValidatedTier(cfg({})), 'outlier');
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_MECHANISM:'false' })), 'adjacent');
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'36000', VALIDATED_COMMENTS:'95' })), 'recent');
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'1000', VALIDATED_COMMENTS:'2' })), 'adjacent');
});

test('curadoria: sinal prévio abre a porta, performance decide camada, fidelidade decide entrada', () => {
  const cfg = (o) => loadConfig({ VALIDATED_PRODUCT:'true', VALIDATED_TIER:'outlier',
    VALIDATED_FORM:'true', VALIDATED_MECHANISM:'true', VALIDATED_IMAGE_DESCRIPTION:'true',
    REFERENCE_PROFILE:'@achadinhos_imperr', ...o });
  // Sem performance conhecida: curadoria sustenta recente fiel, nunca outlier.
  assert.equal(classifyValidatedTier(cfg({})), 'recent');
  assert.equal(classifyValidatedTier(cfg({ REFERENCE_PROFILE:'@perfil.desconhecido' })), 'adjacent');
  // Produto comum sem uau, curado + reação acima da média do perfil: recente fiel.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'8000', VALIDATED_COMMENTS:'40', VALIDATED_PROFILE_MEDIAN_PLAYS:'6000' })), 'recent');
  // Performance conhecida e fraca contradiz o prior da curadoria: adjacente.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'1000', VALIDATED_COMMENTS:'2', VALIDATED_PROFILE_MEDIAN_PLAYS:'6000' })), 'adjacent');
  // Outlier só com performance comprovada, mesmo vindo de perfil curado.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'958866', VALIDATED_COMMENTS:'3619' })), 'outlier');
  // Fidelidade é o portão de entrada: sem ela, nem curadoria nem performance entram.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'958866', VALIDATED_IMAGE_DESCRIPTION:'false' })), 'adjacent');
  // Flag explícita de curadoria vale para perfil grande fora da lista monitorada.
  assert.equal(classifyValidatedTier(cfg({ REFERENCE_PROFILE:'@outro.grande', VALIDATED_CURATED_PROFILE:'true' })), 'recent');
  // Lista monitorada expandida em 2026-12-21: 4 originais + 8 grandes verificados.
  assert.equal(CURATED_REFERENCE_PROFILES.length, 12);
  for (const handle of ['achadinhos.imperdiveis','achadinhoschef','achadinhodeverdade',
    'achadinhos.excelentes','shopirados','achadinhos','becodosachadinhos','especialistautilitario']) {
    assert.ok(CURATED_REFERENCE_PROFILES.includes(handle), handle);
    assert.equal(classifyValidatedTier(cfg({ REFERENCE_PROFILE:`@${handle}` })), 'recent');
  }
});

test('Shopee Vídeos: demonstração obrigatória, evidência visível classifica, sem inventar divulgadores', () => {
  const cfg = (o) => loadConfig({ VALIDATED_PRODUCT:'true', VALIDATED_SOURCE:'shopee-videos', VALIDATED_TIER:'outlier',
    VALIDATED_PLAYS:'150000', VALIDATED_COMMENTS:'600', VALIDATED_FORM:'true', VALIDATED_MECHANISM:'true',
    VALIDATED_IMAGE_DESCRIPTION:'true', VIDEO_DEMONSTRATED:'true', ...o });
  assert.equal(classifyValidatedTier(cfg({})), 'recent'); // fase 5: Shopee Vídeos candidate tem teto recente
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_EXPANSION_SOURCE_STATUS:'probation' })), 'outlier');
  assert.equal(classifyValidatedTier(cfg({ VIDEO_DEMONSTRATED:'false' })), 'adjacent');
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'20000', VALIDATED_COMMENTS:'20', VIDEO_SALES:'150' })), 'recent');
});

test('abastecimento: variantes API giram e backfill conta posts sem inventar resultado', async () => {
  const { searchVariantForAttempt } = await import('../dist/run.js');
  const { backfillMechanismPosts } = await import('../dist/state.js');
  const attempts = [0,1,2,3,4,5,6,7].map(i => JSON.stringify(searchVariantForAttempt(i,0)));
  assert.equal(new Set(attempts).size, 7);
  // vendidos pesa dobrado: piso de vendas é o que mais reprova keyword
  assert.equal(attempts.filter(v => v === JSON.stringify({ listType: 2, sortType: 2 })).length, 2);
  const state = { posted: { a:{postedAt:'2026-12-20T00:00:00Z',title:'Luminária LED sensor',category:'luminária',mechanism:'luminaria-led'},
    b:{postedAt:'2026-12-21T00:00:00Z',title:'Luminária LED solar',category:'luminária',mechanism:'luminaria-led'} },
    queue:[], priceHistory:{}, mechanismResults:{} };
  backfillMechanismPosts(state);
  assert.equal(state.mechanismResults['luminaria-led'].posts, 2);
  assert.equal(state.mechanismResults['luminaria-led'].sales, 0);
});

test('recência/velocidade/impulso: recente acelerando sobe, velho sem impulso cai', () => {
  const cfg = (o) => loadConfig({ VALIDATED_PRODUCT:'true', VALIDATED_TIER:'recent',
    VALIDATED_FORM:'true', VALIDATED_MECHANISM:'true', VALIDATED_IMAGE_DESCRIPTION:'true',
    REFERENCE_PROFILE:'@achadinhos_imperr',
    VALIDATED_PUBLISHED_AT:'2026-12-21T08:00:00-03:00',
    VALIDATED_SNAPSHOT_AT:'2026-12-21T14:00:00-03:00', ...o });
  // 30 mil em 6h = 5.000/h: outlier mesmo com total menor que 100 mil.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'30000', VALIDATED_COMMENTS:'120' })), 'outlier');
  const m = validatedMomentum(cfg({ VALIDATED_PLAYS:'30000', VALIDATED_COMMENTS:'120' }));
  assert.equal(m.ageHours, 6); assert.equal(m.playsPerHour, 5000); assert.equal(m.commentsPerHour, 20);
  assert.equal(m.snapshotAt, '2026-12-21T17:00:00.000Z');
  // 4 mil em 6h (~667/h): recente fiel por velocidade, sem total de recente clássico.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'4000', VALIDATED_COMMENTS:'10' })), 'recent');
  // Impulso: 2 mil às 11h -> 8 mil às 14h (2.000/h no intervalo, acelera) = outlier.
  const impulse = cfg({ VALIDATED_PLAYS:'8000', VALIDATED_COMMENTS:'60',
    VALIDATED_PREVIOUS_PLAYS:'2000', VALIDATED_PREVIOUS_COMMENTS:'10',
    VALIDATED_PREVIOUS_SNAPSHOT_AT:'2026-12-21T11:00:00-03:00' });
  assert.ok(validatedMomentum(impulse).impulseRatio >= MOMENTUM_THRESHOLDS.impulseOutlierRatio);
  assert.equal(classifyValidatedTier(impulse), 'outlier');
  // Outlier velho sem impulso: 110 mil há 10 dias, velocidade baixa = recente, não outlier.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'110000', VALIDATED_COMMENTS:'600',
    VALIDATED_PUBLISHED_AT:'2026-12-11T14:00:00-03:00' })), 'recent');
  // Muito velho e parado: 150 mil há 20 dias = adjacente comum.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PLAYS:'150000', VALIDATED_COMMENTS:'600',
    VALIDATED_PUBLISHED_AT:'2026-12-01T14:00:00-03:00' })), 'adjacent');
  // Curadoria sem performance fora da janela fresca não sustenta recente.
  assert.equal(classifyValidatedTier(cfg({ VALIDATED_PUBLISHED_AT:'2026-12-15T14:00:00-03:00' })), 'adjacent');
  // Shopee Vídeos: mesma régua de velocidade (views/h), demonstração obrigatória.
  const video = (o) => loadConfig({ VALIDATED_PRODUCT:'true', VALIDATED_SOURCE:'shopee-videos',
    VALIDATED_FORM:'true', VALIDATED_MECHANISM:'true', VALIDATED_IMAGE_DESCRIPTION:'true',
    VIDEO_DEMONSTRATED:'true', VALIDATED_PUBLISHED_AT:'2026-12-21T10:00:00-03:00',
    VALIDATED_SNAPSHOT_AT:'2026-12-21T14:00:00-03:00', ...o });
  assert.equal(classifyValidatedTier(video({ VALIDATED_PLAYS:'16000', VALIDATED_COMMENTS:'40' })), 'recent'); // candidate
  assert.equal(classifyValidatedTier(video({ VALIDATED_PLAYS:'16000', VALIDATED_COMMENTS:'40', VALIDATED_EXPANSION_SOURCE_STATUS:'probation' })), 'outlier');
  assert.equal(classifyValidatedTier(video({ VALIDATED_PLAYS:'16000', VALIDATED_COMMENTS:'40',
    VALIDATED_PUBLISHED_AT:'2026-12-05T14:00:00-03:00' })), 'adjacent');
});


test('fila fraca 21/12: envelope, papa-bolinhas e comedouro não passam no portão de qualidade', () => {
  const weak = [
    { title:'Envelope de Dinheiro Foldable Natalino com Cartão e Envelope Vermelho – Presente Criativo de Natal', price:35, originalPrice:35, discountPct:71, rating:5, sold:759, commission:1.05 },
    { title:'Papa Bolinhas Eletrico Tira Pelos de Roupas Removedor Aparador Sem Fio Recarregável', price:21.5, originalPrice:21.5, discountPct:23, rating:4.9, sold:7903, commission:0.645 },
    { title:'Alimentador Comedouro Automático Cães e Gatos 4 Litros Dispenser Ração Pet Digital Programável', price:159, originalPrice:159, discountPct:20, rating:4.8, sold:175, commission:4.77 },
    { title:'Bebedouro E Comedouro Tigela Inox Alimentador Automático Gravidade Pet Cachorros Gatos', price:79.9, originalPrice:79.9, discountPct:50, rating:4.9, sold:355, commission:2.397 },
  ];
  for (const o of weak) assert.match(marginalQualityReason(o), /candidato marginal/, o.title);
  // Título recheado não transforma comedouro comum em achadinho forte:
  // 3 em 1 + automático + pet dava desejo 31/score 81 sem mecanismo novo.
  assert.match(differentialReason({ title:'Comedouro E Bebedouro Elevado Pet 3 Em 1 Com Tigelas Removíveis E Abastecimento Automático', price:25.89, originalPrice:25.89, discountPct:57, rating:5, sold:304, commission:3.3657 }), /batido sem mecanismo novo/);
  assert.equal(marginalQualityReason({ title:'Descascador elétrico automático de legumes', price:49.9, originalPrice:49.9, discountPct:50, rating:4.8, sold:1200, commission:4.99 }), null);
});

test('ventilador/climatizador/mini ar: mesmo mecanismo, cooldown bloqueia repetido', async () => {
  const { mechanismOf, mechanismCapReason, BLOCKED_ITEM_IDS } = await import('../dist/dedup.js');
  const titles = [
    'MINI Refrigerador De Ar Ventilador Umidificador Dupla Giratório Climatizador',
    'Mini Ventilador Climatizador Ar Condicionado Umidificador Portátil USB Led',
    'Mini Ar Condicionado Climatizador Umidificador Ventilador Água Com LED Portátil',
    'Mini Ar Condicionado Portátil Umidificador De Ventilador De Mesa USB',
    'Mini ventilador portátil para desktop mesa recarregável',
  ];
  for (const title of titles) assert.equal(mechanismOf({ title, category:'mini ar condicionado portátil usb' }), 'ventilador-climatizador-portatil', title);
  const state = emptyState();
  titles.slice(0,4).forEach((title,i)=>{ state.posted[String(i)]={ postedAt:new Date(NOW.getTime()-(i+1)*86400000).toISOString(), title, category:'mini ar condicionado portátil' }; });
  assert.match(mechanismCapReason({ title:titles[4], category:'mini ar condicionado portátil usb' }, state, NOW), /cooldown mecanismo ventilador-climatizador-portatil/);
  assert.ok(BLOCKED_ITEM_IDS.has('58203875940'));
});
