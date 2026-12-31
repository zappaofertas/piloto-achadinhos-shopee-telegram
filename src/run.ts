/**
 * Ciclo do piloto — orquestra coleta -> filtro -> score -> dedup -> fila -> postagem.
 *
 * Regras duras:
 * - Em dry-run (default), apenas LOGA o que seria postado. Nunca chama o
 *   Telegram, nunca marca nada como postado.
 * - Postagem real só se POSTING_ENABLED='true' E DRY_RUN='false' E token
 *   presente — e mesmo assim delegada a um `sender` injetável (o agente de
 *   Telegram implementa o envio; sem sender, nada é enviado). O main()
 *   injeta o sender (createOfferSender) quando as condições são atendidas.
 * - Intervalo entre posts: após cada post, `state.nextPostAfter` é sorteado
 *   (25–45 min); o ciclo não posta antes dele, mesmo com o cron de 15 min.
 * - Repost por queda de preço sai com a mensagem de queda (preço anterior
 *   real passado ao sender), não com a mensagem normal.
 * - Revalidação: o preço é conferido segundos antes de postar (getOffer);
 *   se o preço subiu ou o desconto sumiu, a oferta é descartada e registrada.
 * - Sem credenciais da Shopee, nenhuma oferta é inventada: o ciclo usa só o
 *   modo manual — e ofertas manuais sem preço validado nunca são postadas.
 * - Nenhuma chamada ao Telegram é feita neste arquivo.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canPostReally, config as defaultConfig, hasShopeeCredentials, loadKeywords, type PilotConfig } from './config.js';
import { BLOCKED_ITEM_IDS, broadCategoryOf, dedupReason, mechanismCapReason, mechanismOf, pruneDuplicateQueue, MAX_BROAD_LAST_40, MAX_BROAD_PER_DAY, MAX_MECHANISM_PER_7_DAYS, MAX_MECHANISM_PER_DAY, MAX_OUTROS_PER_DAY } from './dedup.js';
import { subIdsForOffer } from './chain.js';
import { inboxEntryToConfig, loadValidatedInbox, pendingInboxEntries, saveValidatedInbox } from './inbox.js';
import { loadManualOffers } from './manual.js';
import { dequeueDiverse, discoveryLaneOf, discoveryQuotaReason, enqueue, isQueueExpired, needsQueueRevalidation, queueAgeHours } from './queue.js';
import { canPostNow, isRepostEligible, nextPostTime, recordFailure, isWithinWindow } from './scheduler.js';
import { differentialReason, isCommodityTitle, marginalQualityReason, scoreBreakdown, wowTermHits } from './scoring.js';
import { isTransientShopeeError, ShopeeClient } from './shopee.js';
import { loadState, markPosted, recordChannelMembers, recordPrice, resetDailyCounterIfNeeded, saveState, todayInSaoPaulo, DEFAULT_STATE_PATH } from './state.js';
import { analyzeDissemination, parseRadarObservations, sourceByHandle, sourceScore, summarizeCommentIntent } from './radar.js';
import { assessIdentification, compareListings, parseCandidateEvidence, type IdentificationAssessment } from './identification.js';
import { assessOpportunity, explorationQuotaReason } from './opportunity.js';
import { assessCompetition, assessMetaAdSignal, parseCompetitionMeasurement, parseMetaAdMeasurement } from './shoradar.js';
import { resultCalibrationForOffer } from './results.js';
import { assessExpansionSignal, classifyTrendNeed, expansionQuotaReason, expansionSourceByHandle, expansionSourceById, expansionSourceScore, isExpansionPlatform, type ExpansionEvidenceKind, type ExpansionPlatform, type ExpansionSourceStatus } from './expansion.js';
import { createOfferSender, getChatMemberCount, sendText } from './telegram.js';
import type { Offer, OfferSender, PilotState, RunCycleOptions, RunCycleResult } from './types.js';

export const DEFAULT_KEYWORDS_PATH = resolve('data/keywords.json');
export const DEFAULT_MANUAL_LINKS_PATH = resolve('data/manual-links.json');

/**
 * ABASTECIMENTO (2026-12-14): o ciclo tentava UMA keyword por hora; se ela
 * rendesse 0 enfileiradas e a fila só tivesse categoria bloqueada por
 * diversidade, o canal ficava horas sem postar (2 posts até 14h). Agora o
 * ciclo gira keywords até a fila ter TARGET_POSTABLE_QUEUE ofertas
 * postáveis, no máximo MAX_KEYWORD_ATTEMPTS keywords. Filtros/score/
 * dedup/diversidade NÃO mudam — muda a largura da busca.
 */
export const TARGET_POSTABLE_QUEUE = 10;
const SEARCH_VARIANTS = [
  { listType: 2, sortType: 2 }, // top performance / vendidos
  { listType: 0, sortType: 2 }, // recomendados / vendidos
  { listType: 1, sortType: 2 }, // maior comissão / vendidos
  { listType: 2, sortType: 2 }, // vendidos de novo: piso de vendas é o que mais reprova
  { listType: 0, sortType: 4 }, // recomendados / menor preço (desconto é o 2º piso)
  { listType: 2, sortType: 1 }, // top performance / relevância
  { listType: 0, sortType: 1 }, // recomendados / relevância
  { listType: 1, sortType: 5 }, // maior comissão / comissão
] as const;
/**
 * Feeds amplos da API (keyword vazia): descoberta além das keywords,
 * equivalente automatizável de tendência/top performance. Não é
 * Shopee Vídeos nem inventa views/divulgadores; candidatos passam
 * pelos mesmos pisos, diferencial e anti-repetição.
 */
export const DISCOVERY_FEEDS = [
  { label: 'feed top performance vendidos', listType: 2, sortType: 2 },
  { label: 'feed recomendados vendidos', listType: 0, sortType: 2 },
  { label: 'feed top performance relevancia', listType: 2, sortType: 1 },
  { label: 'feed recomendados relevancia', listType: 0, sortType: 1 },
  { label: 'feed maior comissao comissao', listType: 1, sortType: 5 },
] as const;
const feedToken = (i: number) => `__feed__:${i % DISCOVERY_FEEDS.length}`;
/**
 * Sequência de descoberta (auditoria 2026-12-21, run 50874706871):
 * 1.814 ofertas avaliadas, 4 enfileiradas — TODAS dos feeds amplos;
 * keywords renderam 0 (desconto/vendas/nota abaixo dos pisos).
 * Correção só de descoberta, pisos intactos:
 * - cada feed entra UMA vez por ciclo, cedo (1 a cada 5 tentativas) e
 *   com paginação profunda (ver pages no ciclo); repetir o mesmo feed
 *   no mesmo ciclo só reavalia os mesmos itens;
 * - feed maior-comissão/vendidos saiu: devolveu 0 nós com keyword vazia;
 * - keywords amostradas por stride primo sobre a lista inteira: o
 *   rodízio sequencial cobria só uma fatia vizinha de mecanismos por
 *   ciclo e nunca chegava às keywords prioritárias do topo.
 */
export function buildDiscoverySequence(keywords: string[], startIdx: number, slot = 0): string[] {
  const n = keywords.length;
  if (n === 0) return DISCOVERY_FEEDS.map((_, i) => feedToken(i + slot));
  let stride = 29;
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  while (gcd(stride, n) !== 1) stride += 2;
  const sampled: string[] = [];
  for (let i = 0; i < n; i++) sampled.push(keywords[(startIdx + i * stride) % n]);
  const sequence: string[] = [];
  let feedIdx = 0;
  sampled.forEach((kw, i) => {
    if (i % 4 === 0 && feedIdx < DISCOVERY_FEEDS.length) {
      sequence.push(feedToken(feedIdx + slot));
      feedIdx += 1;
    }
    sequence.push(kw);
  });
  while (feedIdx < DISCOVERY_FEEDS.length) { sequence.push(feedToken(feedIdx + slot)); feedIdx += 1; }
  return sequence;
}
export function searchVariantForAttempt(attempt: number, slot = 0) {
  return SEARCH_VARIANTS[Math.abs(attempt + slot) % SEARCH_VARIANTS.length];
}
export const MAX_KEYWORD_ATTEMPTS = 36;
/** Auditoria 2026-12-23 (§9.3/P0): validadas até 4/dia e FIM do teto
 * de 1/tema/dia — tema repetido com mecanismo diferente pode entrar;
 * o que continua proibido é repetir MECANISMO. Zona provável-bom tem
 * teto próprio de 1/dia. */
export const MAX_VALIDATED_PER_DAY = 4;
export const MAX_PROVAVEL_PER_DAY = 1;
/** Auditoria 2026-12-23 (§9.6/P2): feed genérico é preenchedor
 * residual — no máximo 30% dos posts do dia. */
export const GENERIC_FEED_MAX_SHARE = 0.3;
export function isGenericFeedOrigin(o: { keyword?: string; category?: string }): boolean {
  return ((o.keyword ?? '') || (o.category ?? '')).startsWith('feed ');
}
export function genericFeedCapReason(
  offer: Offer, state: PilotState, queue: Offer[], now = new Date(),
): string | null {
  if (!isGenericFeedOrigin(offer)) return null;
  const today = todayInSaoPaulo(now);
  const postedToday = Object.values(state.posted).filter(p => todayInSaoPaulo(new Date(p.postedAt)) === today);
  const window = [...postedToday, ...queue.filter(o => o.itemId !== offer.itemId)];
  const total = window.length + 1;
  if (total < 4) return null;
  const feedCount = window.filter(o => isGenericFeedOrigin(o)).length + 1;
  return feedCount / total > GENERIC_FEED_MAX_SHARE
    ? `feed genérico acima de 30% do dia (${feedCount}/${total})`
    : null;
}
// Ocasião é produto/mecanismo específico, nunca busca genérica de
// "presente criativo" (foi o que trouxe envelope natalino fraco).
export const OCCASION_KEYWORDS = [
  'caneca termossensivel muda de cor','kit gel infantil sem tela','luminaria cruz fe',
  'tesoura 5 laminas ceia','brinquedo pet interativo natal','presente amigo secreto engracado',
  'album prensa flores viagem','kit laser tag familia','patinhos pelucia cachorro presente',
  'projetor galaxia presente','bola inteligente pet presente','caneta varias cores presente',
] as const;
/** Corte de data das ocasiões (auditoria 2026-12-30): produto de
 * ocasião NÃO posta depois da data da ocasião. Natal vale até 25/12
 * (SP) — depois disso os termos natalinos saem da rotação e dezembro
 * vira ano-novo/verão. Sem o corte, o robô postou árvore de Natal em
 * 29/12, 4 dias depois do Natal. */
export const NATAL_CUTOFF_MONTH = 12;
export const NATAL_CUTOFF_DAY = 25;
const NATAL_KEYWORD_RE = /natal|ceia/;
function spMonthDay(now: Date): { month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',month:'numeric',day:'numeric'}).formatToParts(now);
  return {
    month: Number(parts.find(p=>p.type==='month')?.value),
    day: Number(parts.find(p=>p.type==='day')?.value),
  };
}
/** Já passou da data de Natal (SP)? */
export function isAfterNatalCutoff(now = new Date()): boolean {
  const { month, day } = spMonthDay(now);
  return month === NATAL_CUTOFF_MONTH && day > NATAL_CUTOFF_DAY;
}
/** A oferta é produto de Natal (termo natalino na keyword ou no título)? */
export function isNatalOffer(offer: Offer): boolean {
  const text = `${offer.keyword ?? ''} ${offer.title ?? ''}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
  return NATAL_KEYWORD_RE.test(text);
}
/** Portão de data de ocasião: produto de Natal não entra nem permanece
 * na fila depois de 25/12. Validado fiel e manual seguem suas regras
 * próprias (mesma isenção do portão de classe). */
export function occasionDateGateReason(offer: Offer, now = new Date()): string | null {
  if (offer.sourceDetail === 'manual' || offer.validated) return null;
  if (!isAfterNatalCutoff(now)) return null;
  if (!isNatalOffer(offer)) return null;
  return `ocasião vencida: produto de Natal após ${NATAL_CUTOFF_DAY}/12 (corte de data da ocasião)`;
}
/** Keywords de ocasião/emoção rotacionadas por calendário (SP). */
export function occasionKeywordsForDate(now = new Date()): string[] {
  const { month } = spMonthDay(now);
  const afterNatal = isAfterNatalCutoff(now);
  const seasonal: Record<number,string[]> = {
    1:['kit gel infantil sem tela','album prensa flores viagem'],
    2:['caneca termossensivel muda de cor','projetor galaxia presente'],
    3:['caneca termossensivel muda de cor','album prensa flores viagem'],
    4:['album prensa flores viagem','caneca termossensivel muda de cor'],
    5:['projetor galaxia presente','caneca termossensivel muda de cor'],
    6:['luminaria cruz fe','kit laser tag familia'],
    7:['kit laser tag familia','bola inteligente pet presente'],
    8:['bola inteligente pet presente','projetor galaxia presente'],
    9:['kit gel infantil sem tela','caneta varias cores presente'],
    10:['kit gel infantil sem tela','patinhos pelucia cachorro presente'],
    11:['tesoura 5 laminas ceia','caneca termossensivel muda de cor'],
    // Pós-25/12: dezembro vira ano-novo/verão (viagem/férias), sem
    // nenhum termo de Natal na rotação.
    12: afterNatal
      ? ['kit gel infantil sem tela','album prensa flores viagem']
      : ['tesoura 5 laminas ceia','patinhos pelucia cachorro presente'],
  };
  const all = [...(seasonal[month] ?? []), ...OCCASION_KEYWORDS.filter(k=>!(seasonal[month]??[]).includes(k))];
  // Pós-corte, termo natalino não volta nem pela lista geral.
  return afterNatal ? all.filter(k=>!NATAL_KEYWORD_RE.test(k)) : all;
}
function priceHistoryFor(state: PilotState, offer: Offer): number[] {
  const firstSeen = Date.parse(offer.firstSeenAt ?? '');
  return (state.priceHistory[offer.itemId] ?? [])
    .filter(h => {
      const at = Date.parse(h.at);
      if (!Number.isFinite(at) || !Number.isFinite(firstSeen)) return h.price !== offer.price;
      // Baseline gravada ao enfileirar não é evidência anterior e não
      // pode derrubar o próprio desconto na reavaliação seguinte.
      if (h.price === offer.price && Math.abs(at - firstSeen) < 3600000) return false;
      return at < firstSeen || h.price !== offer.price;
    })
    .map(h => h.price);
}
function enrichOffer(offer: Offer, state: PilotState, now: Date): Offer {
  // Auditoria 2026-12-23 (§4.7): validado SEM camada classificada não
  // ganha mais isenção de "recente" automática — camada se prova na
  // classificação, não se presume.
  const withTier = { ...offer };
  const discoveryLane = discoveryLaneOf(withTier);
  const mechanism = mechanismOf(withTier);
  const breakdown = scoreBreakdown({ ...withTier, priceHistory: priceHistoryFor(state, withTier),
    mechanismResult: state.mechanismResults?.[mechanism], nowIso: now.toISOString() });
  // Fase 4: categoria/fonte só ajustam margem do aprendizado do
  // mecanismo, com amostra mínima; total continua limitado a ±5.
  const resultCalibration = resultCalibrationForOffer(state, {
    mechanism, category: broadCategoryOf(withTier),
    source: withTier.referenceProfile ?? withTier.discoverySource ?? withTier.discoveryLane,
  });
  const learningDelta = Math.round((resultCalibration.total - breakdown.learning) * 10) / 10;
  if (learningDelta !== 0) {
    breakdown.learning = resultCalibration.total;
    breakdown.total = Math.round(Math.max(0, Math.min(100, breakdown.total + learningDelta)));
  }
  if (withTier.radarSourceScore !== undefined && resultCalibration.source !== 0) {
    withTier.radarSourceScore = Math.max(0, Math.min(100, Math.round((withTier.radarSourceScore + resultCalibration.source) * 10) / 10));
  }
  const scored: Offer = { ...withTier, discoveryLane, score: breakdown.total,
    scoreComponents: { desire: breakdown.desire, proof: breakdown.proof, commercial: breakdown.commercial,
      freshnessRisk: breakdown.freshnessRisk, learning: breakdown.learning, total: breakdown.total } };
  // Radar fase 3: oportunidade A–E agrega ao score/pisos; não os substitui.
  const mechanismPosts = Object.values(state.posted)
    .filter((posted) => (posted.mechanism ?? mechanismOf(posted)) === mechanism).length;
  scored.opportunity = assessOpportunity(scored, {
    now, mechanismPosts,
    mechanismResult: state.mechanismResults?.[mechanism],
    priceHistory: priceHistoryFor(state, scored),
  });
  return scored;
}
function minScoreFor(offer: Offer, cfg: PilotConfig): number {
  if (offer.validatedTier === 'outlier' || offer.validatedTier === 'provavel') return 0;
  if (offer.validatedTier === 'recent') return Math.min(50, cfg.minScore);
  return cfg.minScore;
}
/** Classe E elimina, exceto manual e carona fiel validada. */
/** Exceção única aprovada por Fábio em 2026-12-22: três itens já na fila
 * ficam apesar da classe C; não autoriza classe C nova na lane comum. */
export const CORE_CLASS_C_GRANDFATHERED_ITEM_IDS = new Set([
  '22493620066', // lavadora de alta pressão sem fio
  '23095162038', // lixeira com sensor 16L
  '22594222138', // bolsa de viagem impermeável
]);
/** Exceção de piso de preço SÓ do LED de tubo (Fábio, 2026-12-25 18:52:
 * "Fazer exceção de piso só para este item"). A entrada do inbox
 * led-valvula-tubo-neon-2026-12-26 (productKey led-valvula-tubo —
 * re-registro da entrada de 2026-12-25, descartada por cota de
 * caronas/dia e não por produto; decisão do Fábio de 2026-12-25 19:53)
 * é a carona do vídeo de 9,9M de plays do @wheelzglow.club; os anúncios
 * fiéis do tubo custam R$ 9,70–10,80, abaixo do piso geral de R$ 15.
 * A exceção reduz SÓ o piso DESTA entrada para R$ 9 — desconto,
 * fidelidade, anti-repetição, tetos e janela continuam valendo, e
 * nenhum outro produto/entrada herda o piso menor: a amarração é
 * id da entrada + productKey + mecanismo 'led', lidos da config do
 * ciclo (consumo do inbox) ou do carimbo na oferta (revalidações da
 * fila com a config base). */
export const PRICE_FLOOR_EXCEPTION_ENTRY_ID = 'led-valvula-tubo-neon-2026-12-26';
export const PRICE_FLOOR_EXCEPTION_PRODUCT_KEY = 'led-valvula-tubo';
export const PRICE_FLOOR_EXCEPTION_MIN_PRICE_BRL = 9;

export function priceFloorExceptionApplies(offer: Offer, cfg: PilotConfig): boolean {
  const entryId = offer.validatedEntryId ?? cfg.validatedEntryId;
  const productKey = offer.validatedProductKey ?? cfg.validatedProductKey;
  if (entryId !== PRICE_FLOOR_EXCEPTION_ENTRY_ID) return false;
  if (productKey !== PRICE_FLOOR_EXCEPTION_PRODUCT_KEY) return false;
  return mechanismOf(offer) === 'led';
}

/** Piso de preço efetivo desta oferta: o geral, ou o da exceção
 * quando (e só quando) a exceção do LED de tubo se aplica. */
export function effectiveMinPrice(offer: Offer, cfg: PilotConfig): number {
  return priceFloorExceptionApplies(offer, cfg)
    ? Math.min(cfg.minPrice, PRICE_FLOOR_EXCEPTION_MIN_PRICE_BRL)
    : cfg.minPrice;
}
/** Trava 2026-12-22, ESTENDIDA em 2026-12-30: TODAS as lanes de
 * descoberta (core E occasion) só postam classe B ou acima. Classe
 * C/D/E comum não entra nem permanece na fila; validado/manual seguem
 * suas regras próprias (carona fiel nunca é eliminada por classe).
 * A versão original isentava quem não fosse lane 'core' — e a lane
 * 'occasion', inferida do título, virou porta dos fundos: a árvore de
 * Natal classe C postou em 29/12 por estar "em ocasião". */
export function coreClassGateReason(offer: Offer): string | null {
  if (offer.sourceDetail === 'manual' || offer.validated) return null;
  if (CORE_CLASS_C_GRANDFATHERED_ITEM_IDS.has(offer.itemId)) return null;
  const cls = offer.opportunity?.classification;
  if (!cls || cls === 'A' || cls === 'B') return null;
  return `classe ${cls} fora da lane comum (só B ou acima)`;
}

export function opportunityEliminates(offer: Offer): boolean {
  if (offer.opportunity?.classification !== 'E') return false;
  if (offer.sourceDetail === 'manual') return false;
  const faithfulRide = Boolean(offer.validated &&
    (offer.validatedTier === 'outlier' || offer.validatedTier === 'recent' || offer.validatedTier === 'provavel'));
  return !faithfulRide;
}

/**
 * Auditoria 2026-12-23 (§9.4.2/P0): aprovação de Telegram do motor de
 * oportunidade PASSA A TRAVAR. Antes o robô reprovava e postava o
 * mesmo produto no mesmo ciclo (tapete pet, 23/12). Manual é exceção.
 */
export function telegramApprovalBlocks(offer: Offer): boolean {
  if (offer.sourceDetail === 'manual') return false;
  // Carona fiel (validado outlier/recente/provável com identificação
  // forte/confirmada) tem a MESMA isenção do opportunityEliminates:
  // a performance da referência + fidelidade substituem os sinais
  // fracos do anúncio (vendas/nota) que reprovam a distribuição.
  // Caso real 2026-12-24: impressora inkjet de mão (@gabienaomi_br,
  // 739.203 plays) enfileirou validada e foi DESCARTADA na postagem
  // por este portão (runs 51639612680/51639916468) — a carona nunca
  // postava. Sem a isenção, validado fiel de anúncio fraco é letra
  // morta; com ela, o portão segue travando todo o resto.
  const faithfulRide = Boolean(offer.validated &&
    (offer.validatedTier === 'outlier' || offer.validatedTier === 'recent' || offer.validatedTier === 'provavel'));
  if (faithfulRide) return false;
  return offer.opportunity?.approvals.distribution.telegram.status === 'rejeitado';
}

export function validatedLimitReason(offer: Offer, state: PilotState, queue: Offer[], now = new Date()): string | null {
  const todayForExpansion = todayInSaoPaulo(now);
  const expansionWindow = [
    ...Object.values(state.posted).filter(p => todayInSaoPaulo(new Date(p.postedAt)) === todayForExpansion),
    ...queue.filter(o => o.itemId !== offer.itemId),
  ];
  const expansionReason = expansionQuotaReason(offer, expansionWindow, todayForExpansion);
  if (expansionReason) return expansionReason;
  if (!offer.validated || offer.validatedTier === 'adjacent') return null;
  const today = todayInSaoPaulo(now);
  const postedToday = Object.values(state.posted).filter(p => p.discoveryLane === 'validated' && todayInSaoPaulo(new Date(p.postedAt)) === today);
  const queued = queue.filter(o => o.itemId !== offer.itemId && discoveryLaneOf(o) === 'validated');
  if (postedToday.length + queued.length >= MAX_VALIDATED_PER_DAY) return `limite de caronas validadas: ${MAX_VALIDATED_PER_DAY}/dia`;
  if (offer.validatedTier === 'provavel') {
    const provavelToday = postedToday.filter(p => p.validatedTier === 'provavel').length +
      queued.filter(o => o.validatedTier === 'provavel').length;
    if (provavelToday >= MAX_PROVAVEL_PER_DAY) return `limite zona provável-bom: ${MAX_PROVAVEL_PER_DAY}/dia`;
  }
  if (offer.discoverySource === 'shopee-videos') {
    const videosToday = postedToday.filter(p => p.discoverySource === 'shopee-videos').length +
      queued.filter(o => o.discoverySource === 'shopee-videos').length;
    if (videosToday >= 1) return 'limite Shopee Vídeos: 1 carona/dia dentro da cota validada de 20%';
  }
  return null;
}

/**
 * Escolhe a keyword do ciclo por rodízio (dia + hora + nº de posts do dia).
 *
 * CORREÇÃO 2026-12-10: o rodízio antigo usava só (dia + posts do dia).
 * Como o estado não persistia entre execuções do GitHub Actions, os posts
 * do dia eram sempre 0 e TODOS os ciclos buscavam a mesma keyword
 * ("brinquedos") — cujas 50 ofertas eram todas descartadas pelos filtros.
 * A hora entra no rodízio para a keyword mudar a cada hora mesmo sem
 * estado persistido; os posts do dia continuam variando dentro da hora.
 */
export function pickKeyword(keywords: string[], statePostsToday: number, now = new Date()): string {
  if (keywords.length === 0) return 'achadinhos';
  const slot15 = Math.floor(now.getTime() / (15 * 60 * 1000));
  return keywords[(slot15 + statePostsToday) % keywords.length];
}
/** Perfis grandes monitorados: curadoria apurada, sinal prévio da carona. */
export const CURATED_REFERENCE_PROFILES = [
  'achadinhos_imperr', 'samuraidosachadinhos', 'elegancia_economica_', 'topsdosachadoss',
  'achadinhos.imperdiveis', 'achadinhoschef', 'achadinhodeverdade', 'achadinhos.excelentes',
  'shopirados', 'achadinhos', 'becodosachadinhos', 'especialistautilitario',
];
export function isCuratedReference(cfg: PilotConfig): boolean {
  if (cfg.validatedSource !== 'reference-profile') return false;
  if (cfg.validatedCuratedProfile) return true;
  const handle = cfg.referenceProfile.trim().toLowerCase().replace(/^@/, '');
  return CURATED_REFERENCE_PROFILES.includes(handle);
}
/**
 * Recência, velocidade e impulso da referência (Fábio, 2026-12-21):
 * tempo de postagem recente, plays/comentários por hora desde a
 * publicação e aceleração entre duas leituras (snapshots) contam —
 * para perfis de referência e Shopee Vídeos.
 * Janela de frescor: quente ≤24h, fresca ≤72h, velha >7 dias.
 * - Recente acelerando sobe de camada mesmo com total menor:
 *   ≤48h e ≥2.500 plays/h (ou ≥25 comentários/h) com ≥10 mil plays
 *   = outlier; ≤72h e ≥500 plays/h (ou ≥5 comentários/h) com ≥3 mil
 *   plays = no mínimo recente fiel.
 * - Impulso entre snapshots: velocidade do intervalo ≥1,5× a
 *   velocidade anterior (e ≥500 plays/h) sustenta/sobe camada;
 *   ≥2× com ≥1.000 plays/h dentro de 72h = outlier.
 * - Outlier velho sem impulso perde prioridade: >7 dias com
 *   <500 plays/h e <5 comentários/h (sem aceleração) cai para
 *   recente; >14 dias com <500 plays/h e <5 comentários/h cai para
 *   adjacente comum. Esfriando (impulso ≤0,5) fora da janela fresca
 *   também rebaixa uma camada.
 * Sem timestamps, comportamento legado (sem promoção por velocidade).
 */
export const MOMENTUM_THRESHOLDS = {
  hotHours: 24, freshHours: 72, oldHours: 7 * 24, staleHours: 14 * 24,
  outlierPlaysPerHour: 2500, outlierCommentsPerHour: 25, outlierMinPlays: 10000,
  recentPlaysPerHour: 500, recentCommentsPerHour: 5, recentMinPlays: 3000,
  impulseUpRatio: 1.5, impulseOutlierRatio: 2, impulseOutlierPlaysPerHour: 1000,
  coolingRatio: 0.5,
} as const;
export interface ValidatedMomentum {
  ageHours?: number; playsPerHour?: number; commentsPerHour?: number;
  intervalPlaysPerHour?: number; intervalCommentsPerHour?: number;
  impulseRatio?: number; momentumScore: number; snapshotAt: string;
}
export function validatedMomentum(cfg: PilotConfig, now = new Date()): ValidatedMomentum {
  const snapshotMs = Date.parse(cfg.validatedSnapshotAt || '');
  const snapshotAt = Number.isFinite(snapshotMs) ? new Date(snapshotMs).toISOString() : now.toISOString();
  const snap = Date.parse(snapshotAt);
  const published = Date.parse(cfg.validatedPublishedAt || '');
  const out: ValidatedMomentum = { momentumScore: 0, snapshotAt };
  if (!Number.isFinite(published) || published > snap) return out;
  const ageHours = (snap - published) / 3600000;
  const denom = Math.max(ageHours, 0.5);
  out.ageHours = Math.round(ageHours * 10) / 10;
  out.playsPerHour = Math.round(cfg.validatedPlays / denom);
  out.commentsPerHour = Math.round((cfg.validatedComments / denom) * 10) / 10;
  const prevSnap = Date.parse(cfg.validatedPreviousSnapshotAt || '');
  if (Number.isFinite(prevSnap) && prevSnap > published && prevSnap < snap &&
      (cfg.validatedPreviousPlays > 0 || cfg.validatedPreviousComments > 0)) {
    const intervalHours = Math.max((snap - prevSnap) / 3600000, 0.25);
    out.intervalPlaysPerHour = Math.round(Math.max(0, cfg.validatedPlays - cfg.validatedPreviousPlays) / intervalHours);
    out.intervalCommentsPerHour = Math.round((Math.max(0, cfg.validatedComments - cfg.validatedPreviousComments) / intervalHours) * 10) / 10;
    const prevAge = Math.max((prevSnap - published) / 3600000, 0.5);
    const prevVelocity = cfg.validatedPreviousPlays / prevAge;
    if (prevVelocity > 0) out.impulseRatio = Math.round((out.intervalPlaysPerHour / prevVelocity) * 100) / 100;
  }
  const velocity = out.intervalPlaysPerHour ?? out.playsPerHour;
  const freshness = ageHours <= MOMENTUM_THRESHOLDS.hotHours ? 30
    : ageHours <= MOMENTUM_THRESHOLDS.freshHours ? 20
    : ageHours <= MOMENTUM_THRESHOLDS.oldHours ? 8 : 0;
  out.momentumScore = Math.round(freshness +
    Math.min(40, Math.log10(velocity + 1) * 12) +
    Math.min(20, (out.intervalCommentsPerHour ?? out.commentsPerHour) * 2) +
    (out.impulseRatio === undefined ? 0 : Math.max(-10, Math.min(10, (out.impulseRatio - 1) * 10))));
  return out;
}
export function assessValidatedCandidate(cfg: PilotConfig, offer: Offer): IdentificationAssessment {
  const candidateEvidence = parseCandidateEvidence(cfg.validatedCandidateEvidenceJson)[offer.itemId] ?? {};
  return assessIdentification({
    title: cfg.validatedReferenceTitle || undefined,
    category: cfg.validatedReferenceCategory || undefined,
    form: cfg.validatedReferenceForm || undefined,
    mechanism: cfg.validatedReferenceMechanism || undefined,
    imageDescription: cfg.validatedReferenceImageDescription || undefined,
    distinctiveFeatures: cfg.validatedDistinctiveFeatures,
  }, {
    ...candidateEvidence,
    title: candidateEvidence.title ?? offer.title,
    category: candidateEvidence.category ?? offer.category,
    checks: {
      form: candidateEvidence.checks?.form ?? (cfg.validatedForm ? true : null),
      mechanism: candidateEvidence.checks?.mechanism ?? (cfg.validatedMechanism ? true : null),
      imageDescription: candidateEvidence.checks?.imageDescription ?? (cfg.validatedImageDescription ? true : null),
      category: candidateEvidence.checks?.category ?? null,
    },
  });
}
export function expansionSourceForConfig(cfg: PilotConfig) {
  if (!isExpansionPlatform(cfg.validatedSource)) return undefined;
  return expansionSourceById(cfg.validatedExpansionSourceId) ??
    expansionSourceByHandle(cfg.validatedSource, cfg.referenceProfile);
}
export function expansionStatusForConfig(cfg: PilotConfig, state?: PilotState): ExpansionSourceStatus {
  const source = expansionSourceForConfig(cfg);
  const persisted = source ? state?.expansionSourcePerformance?.[source.id]?.status : undefined;
  const raw = persisted ?? cfg.validatedExpansionSourceStatus;
  return ['candidate','probation','trusted','paused'].includes(raw)
    ? raw as ExpansionSourceStatus
    : source?.status ?? 'candidate';
}
export function expansionAssessmentForConfig(cfg: PilotConfig, now = new Date(), identification?: IdentificationAssessment, state?: PilotState) {
  const platform = (isExpansionPlatform(cfg.validatedSource) ? cfg.validatedSource : 'tiktok') as ExpansionPlatform;
  const intent = summarizeCommentIntent(cfg.validatedCommentSamples);
  const observations = parseRadarObservations(cfg.validatedObservationsJson);
  const dissemination = cfg.validatedProductKey ? analyzeDissemination(cfg.validatedProductKey, observations, now) : null;
  const momentum = validatedMomentum(cfg, now);
  const evidenceKind = (['demonstrated-product','dissemination','price-signal','trend-need','search-demand','creative-format'].includes(cfg.validatedEvidenceKind)
    ? cfg.validatedEvidenceKind
    : platform === 'telegram-public' ? 'dissemination'
    : ['google-trends','pinterest','tiktok-creative-center'].includes(platform) ? 'trend-need'
    : 'demonstrated-product') as ExpansionEvidenceKind;
  return assessExpansionSignal({
    platform,
    sourceStatus: expansionStatusForConfig(cfg, state),
    evidenceKind,
    demonstrated: cfg.videoDemonstrated,
    identificationEligible: identification?.eligibleForValidatedPriority ??
      (cfg.validatedForm && cfg.validatedMechanism && cfg.validatedImageDescription),
    plays: cfg.validatedPlays || undefined,
    comments: cfg.validatedComments || undefined,
    purchaseIntentRate: intent.sample ? intent.purchaseIntentRate : undefined,
    negativeRate: intent.sample ? intent.negativeRate : undefined,
    saturation: dissemination?.saturation,
    velocityPlaysPerHour: momentum.intervalPlaysPerHour ?? momentum.playsPerHour,
    ageHours: momentum.ageHours,
  });
}
/**
 * Classificação da referência (Fábio, 2026-12-21): tamanho/curadoria do
 * perfil grande abre a porta e é sinal prévio; a PERFORMANCE do post
 * decide prioridade/camada; a FIDELIDADE decide a entrada.
 * Recência/velocidade/impulso modulam a camada (ver acima).
 */
export function classifyValidatedTier(cfg: PilotConfig, now = new Date(), identification?: IdentificationAssessment): 'outlier' | 'recent' | 'adjacent' | 'provavel' {
  if (cfg.validatedFidelity === 'adjacent' || cfg.validatedTier === 'adjacent') return 'adjacent';
  const plays = cfg.validatedPlays; const comments = cfg.validatedComments; const median = cfg.validatedProfileMedianPlays;
  const curated = isCuratedReference(cfg);
  const m = validatedMomentum(cfg, now); const T = MOMENTUM_THRESHOLDS;
  const outlierEvidenceEarly = plays >= 100000 || comments >= 500 || cfg.videoSales >= 1000 || (median > 0 && plays >= median * 3 && comments >= 300);
  // Fase 2: sem correspondência forte/confirmada, adjacente comum e
  // sem herança de prioridade. Sem evidência de referência detalhada,
  // os três checks legados verdadeiros equivalem a forte; qualquer
  // check ausente sem prova textual/distintiva não sustenta carona.
  if (identification) {
    if (!identification.eligibleForValidatedPriority) {
      // Auditoria 2026-12-23 (§9.2/P0): ZONA PROVÁVEL BOM. Fidelidade
      // deixou de ser binária: identificação provável >= 50 + termo
      // distintivo conferido (matchedFeatures) + performance outlier
      // (ou recente com intenção de compra >= 35%) = carona com pisos
      // reduzidos e teto próprio de 1/dia. A boneca enfermeira
      // (provável/63, 677 mil plays) entrava aqui — e morria no piso
      // da lane comum. Provável fraco continua adjacente comum.
      const intent = summarizeCommentIntent(cfg.validatedCommentSamples);
      const recentStrongIntent = (plays >= 10000 || comments >= 100) &&
        intent.sample >= 5 && intent.purchaseIntentRate >= 0.35 && intent.negativeRate <= 0.15;
      const provavelOk = identification.level === 'provavel' && identification.score >= 50 &&
        identification.matchedFeatures.length >= 1 && (outlierEvidenceEarly || recentStrongIntent);
      if (provavelOk && !(m.ageHours !== undefined && m.ageHours > T.staleHours)) return 'provavel';
      return 'adjacent';
    }
  } else if (!cfg.validatedForm || !cfg.validatedMechanism || !cfg.validatedImageDescription) return 'adjacent';
  if (cfg.validatedSource === 'shopee-videos' && !cfg.videoDemonstrated) return 'adjacent';
  const velocity = m.intervalPlaysPerHour ?? m.playsPerHour ?? 0;
  const commentVelocity = m.intervalCommentsPerHour ?? m.commentsPerHour ?? 0;
  const accelerating = (m.impulseRatio ?? 0) >= T.impulseUpRatio && velocity >= T.recentPlaysPerHour;
  const cooling = m.impulseRatio !== undefined && m.impulseRatio <= T.coolingRatio;
  const outlierEvidence = plays >= 100000 || comments >= 500 || cfg.videoSales >= 1000 || (median > 0 && plays >= median * 3 && comments >= 300);
  const aboveProfileAverage = median > 0 && plays > median;
  const recentEvidence = plays >= 10000 || comments >= 100 || cfg.videoSales >= 100 ||
    (median > 0 && plays >= median * 1.5) || (curated && aboveProfileAverage);
  let tier: 'outlier' | 'recent' | 'adjacent' | 'provavel' = outlierEvidence ? 'outlier'
    : recentEvidence ? 'recent'
    : curated && !(plays > 0 || comments > 0 || cfg.videoSales > 0) ? 'recent' : 'adjacent';
  if (m.ageHours !== undefined) {
    // Promoção por velocidade/impulso dentro da janela fresca.
    if (m.ageHours <= 48 && plays >= T.outlierMinPlays &&
        (velocity >= T.outlierPlaysPerHour || commentVelocity >= T.outlierCommentsPerHour)) tier = 'outlier';
    if (m.ageHours <= T.freshHours && (m.impulseRatio ?? 0) >= T.impulseOutlierRatio &&
        velocity >= T.impulseOutlierPlaysPerHour && plays >= T.recentMinPlays) tier = 'outlier';
    if (tier === 'adjacent' && m.ageHours <= T.freshHours && plays >= T.recentMinPlays &&
        (velocity >= T.recentPlaysPerHour || commentVelocity >= T.recentCommentsPerHour || accelerating)) tier = 'recent';
    // Rebaixamento: velho sem impulso não tem a mesma prioridade.
    if (!accelerating && m.ageHours > T.staleHours && velocity < T.recentPlaysPerHour && commentVelocity < T.recentCommentsPerHour) tier = 'adjacent';
    else if (!accelerating && tier === 'outlier' && m.ageHours > T.oldHours &&
        velocity < T.recentPlaysPerHour && commentVelocity < T.recentCommentsPerHour) tier = 'recent';
    else if (cooling && m.ageHours > T.freshHours && tier === 'outlier') tier = 'recent';
    else if (cooling && m.ageHours > T.oldHours && tier === 'recent') tier = 'adjacent';
    // Curadoria sem performance só sustenta recente dentro da janela fresca.
    if (tier === 'recent' && !(plays > 0 || comments > 0 || cfg.videoSales > 0) &&
        m.ageHours > T.freshHours) tier = 'adjacent';
  }
  // Radar fase 1: intenção de compra nos comentários é evidência mais
  // forte que volume de risada; saturação alta sem velocidade reduz
  // espaço competitivo. Não altera fidelidade nem pisos originais.
  const intent = summarizeCommentIntent(cfg.validatedCommentSamples);
  const observations = parseRadarObservations(cfg.validatedObservationsJson);
  const dissemination = cfg.validatedProductKey ? analyzeDissemination(cfg.validatedProductKey, observations, now) : null;
  if (tier === 'adjacent' && intent.sample >= 5 && intent.purchaseIntentRate >= 0.35 && intent.negativeRate <= 0.15 && curated) tier = 'recent';
  if (tier === 'outlier' && dissemination?.saturation === 'alta' && velocity < T.recentPlaysPerHour && !accelerating) tier = 'recent';
  if (isExpansionPlatform(cfg.validatedSource)) {
    const expansion = expansionAssessmentForConfig(cfg, now, identification);
    const rank = { adjacent: 0, provavel: 1, recent: 1, outlier: 2 } as const;
    const capRank = rank[expansion.tierCap as keyof typeof rank] ?? 0;
    if (rank[tier] > capRank) tier = expansion.tierCap;
  }
  return tier;
}

/**
 * Conjuntos da regra de diversidade para a seleção do post deste ciclo.
 * - blockedCategories: mecanismos/categorias amplas nos tetos
 *   hoje (data de America/Sao_Paulo) — não postam mais hoje.
 * - avoidCategories: categoria do post mais recente — evitada quando há
 *   alternativa na fila (o canal nunca repete o tipo do post anterior).
 * Posts antigos sem `category` no estado são ignorados.
 */
export function diversitySets(
  state: PilotState,
  now = new Date(),
): { blockedCategories: Set<string>; avoidCategories: Set<string> } {
  const today = todayInSaoPaulo(now);
  const entries = Object.values(state.posted).map(entry=>({entry,at:new Date(entry.postedAt).getTime(),mech:mechanismOf(entry),broad:broadCategoryOf(entry)})).filter(x=>!Number.isNaN(x.at)).sort((a,b)=>b.at-a.at);
  const blocked = new Set<string>();
  for (const mech of new Set(entries.map(x=>x.mech))) {
    const todayN=entries.filter(x=>x.mech===mech&&todayInSaoPaulo(new Date(x.at))===today).length;
    const weekN=entries.filter(x=>x.mech===mech&&now.getTime()-x.at<7*86400000&&x.at<=now.getTime()).length;
    // 'outros' tem teto próprio (auditoria 2026-12-23): 2/dia, sem isenção.
    if (mech==='outros' ? todayN>=MAX_OUTROS_PER_DAY : (todayN>=MAX_MECHANISM_PER_DAY||weekN>=MAX_MECHANISM_PER_7_DAYS)) blocked.add(mech);
  }
  for (const broad of new Set(entries.map(x=>x.broad))) {
    const todayN=entries.filter(x=>x.broad===broad&&todayInSaoPaulo(new Date(x.at))===today).length;
    const last40=entries.slice(0,40).filter(x=>x.broad===broad).length;
    if (todayN>=MAX_BROAD_PER_DAY||last40>=MAX_BROAD_LAST_40) blocked.add(`ampla:${broad}`);
  }
  const last = entries[0];
  return { blockedCategories: blocked, avoidCategories: last&&last.mech!=='outros'?new Set([last.mech]):new Set() };
}

/** Filtros de qualidade do piloto (config). Devolve o motivo do descarte ou null. */
function normalizeTitle(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const GENERIC_VALIDATED_TERMS = new Set([
  'sincero', 'sincera', 'gato', 'gatinho', 'boneco', 'brinquedo', 'estatua',
  'engracado', 'engracada', 'mesa', 'dedo', 'meio', 'produto', 'oferta',
]);

/**
 * NICHOS PROFUNDOS (Fábio, 2026-12-24 — simplificação da varredura):
 * brinquedos, bebês/criança, pet, casa e acessórios, materiais de
 * construção/ferramentas, automotivo, casa e jardim (+ vizinhos diretos:
 * cozinha, organização, limpeza doméstica, decoração, iluminação,
 * cama/banho, churrasco). Identificação pela keyword de origem da oferta
 * (a categoria da oferta é a própria keyword). Regras nesses nichos:
 *  - mínimo de vendas sobe de 100 para 300;
 *  - 500+ vendas com nota ≥ piso é PROVA FORTE: se o ÚNICO corte for o
 *    desconto entre 15% e o piso (20%), o item PASSA com a exceção
 *    registrada (deepNicheException). Qualquer outro corte segue valendo.
 * Fora desses nichos, os pisos originais não mudam.
 *
 * ATUALIZAÇÃO 2026-12-24 13:31 (ordem expressa do Fábio): o piso geral
 * de desconto desceu de 20% para 10% em TODA a seleção. Com isso, a
 * exceção de desconto acima fica dormente no default (a faixa 15–19%
 * já passa pelo piso geral); o mecanismo segue no código para o caso
 * de o piso voltar a subir via MIN_DISCOUNT_PCT. O mínimo de vendas
 * de 300 nestes nichos e a prova forte de 500+ vendas seguem valendo.
 */
const DEEP_NICHE_TERMS = [
  // brinquedos
  'brinquedo', 'brinquedos', 'montessori', 'quebra-cabeca', 'quebra cabeca', 'pelucia',
  'massinha', 'tabuleiro', 'blocos de montar', 'bloco magnetico',
  // bebês / criança
  'bebe', 'infantil', 'crianca', 'mamadeira', 'fralda', 'banheira bebe',
  'tapete atividades', 'mordedor', 'babador',
  // pet
  'pet', 'gato', 'cachorro', 'comedouro', 'coleira', 'aquario',
  // casa e acessórios (+ vizinhos: cozinha, organização, limpeza, decoração)
  'casa', 'cozinha', 'banheiro', 'organizador', 'organizadora', 'decoracao',
  'luminaria', 'cortina', 'chuveiro', 'torneira', 'esfregao', 'mop',
  'limpeza', 'airfryer', 'seladora', 'lixeira', 'cabide', 'varal',
  'colchao', 'travesseiro', 'utensilios',
  // materiais de construção / ferramentas
  'ferramenta', 'ferramentas', 'furadeira', 'parafusadeira', 'trena', 'nivel laser',
  'medidor de distancia', 'soquete', 'soquetes', 'alicate', 'lixadeira', 'construcao',
  'reforma', 'encanamento', 'desentupidor', 'cola quente',
  // automotivo
  'carro', 'automotivo', 'veicular', 'veiculo', 'pneu', 'retrovisor', 'moto',
  // casa e jardim (+ vizinho churrasco)
  'jardim', 'poda', 'mangueira', 'grama', 'irrigacao', 'vaso de planta',
  'jardinagem', 'churrasqueira', 'churrasco', 'rede de descanso',
];

export function isDeepNicheKeyword(keyword: string | undefined): boolean {
  if (!keyword) return false;
  const normalized = normalizeTitle(keyword).trim();
  const tokens = new Set(normalized.split(/\s+/));
  return DEEP_NICHE_TERMS.some((t) =>
    t.includes(' ') ? normalized.includes(t) : tokens.has(t));
}

/** Piso de vendas efetivo: 300 nos nichos profundos, cfg.minSold nos demais. */
export function effectiveMinSold(offer: Offer, cfg: PilotConfig): number {
  return isDeepNicheKeyword(offer.keyword) ? Math.max(cfg.minSold, 300) : cfg.minSold;
}

/**
 * Exceção de desconto dos nichos profundos: devolve o registro da
 * exceção quando ela se aplica (desconto 15%–piso, 500+ vendas, nota ≥
 * piso, nicho profundo), ou null. O desconto continua sendo o único
 * piso afrouxado: quem passa por aqui ainda enfrenta nota, vendas,
 * preço, diferencial, score e anti-repetição normalmente.
 */
export function deepNicheExceptionNote(offer: Offer, cfg: PilotConfig): string | null {
  if (!isDeepNicheKeyword(offer.keyword)) return null;
  if (offer.discountPct < 15 || offer.discountPct >= cfg.minDiscountPct) return null;
  if (offer.sold < 500 || offer.rating < cfg.minRating) return null;
  return `exceção nichos profundos (Fábio 2026-12-24): desconto ${offer.discountPct}% (15–${cfg.minDiscountPct}%) aceito por prova forte — ${offer.sold} vendas, nota ${offer.rating}`;
}

/**
 * Título fiel ao produto validado? Termo genérico solto nunca basta:
 * em 21/12, "sincero" sozinho postou um broche anime errado. Fidelidade
 * exige frase distintiva (2+ palavras) presente no título, ou termo único
 * não genérico. Sem termos, aceita a keyword forçada.
 */
export function isValidatedTitle(title: string, terms: string[]): boolean {
  if (terms.length === 0) return true;
  const t = normalizeTitle(title);
  return terms.some((term) => {
    const normalized = normalizeTitle(term).trim();
    if (!normalized || GENERIC_VALIDATED_TERMS.has(normalized)) return false;
    return t.includes(normalized);
  });
}

/**
 * Grupos de termos OBRIGATÓRIOS combinados (Fábio, 2026-12-24): cada
 * grupo é uma string com alternativas separadas por '|' e o título
 * precisa casar com TODOS os grupos. Caso real: o validado do
 * aquecedor de caneca aceitou a base de silicone sozinha (3 vendas)
 * porque "aquecedor de caneca" casava no título dela — com os grupos
 * ["caneca", "aquecedor|base"] exigidos em conjunto E o kit sendo
 * caneca+base, item parcial não passa mais.
 */
export function matchesRequiredTermGroups(title: string, groups: string[]): boolean {
  if (!groups || groups.length === 0) return true;
  const t = normalizeTitle(title);
  return groups.every((group) => {
    const alternatives = group.split('|').map((a) => normalizeTitle(a).trim()).filter(Boolean);
    if (alternatives.length === 0) return true;
    return alternatives.some((a) => t.includes(a));
  });
}

/** Título candidato de validado: termos de fidelidade (algum) E todos
 * os grupos obrigatórios combinados, quando configurados. */
export function isValidatedCandidateTitle(title: string, terms: string[], requiredGroups: string[]): boolean {
  return isValidatedTitle(title, terms) && matchesRequiredTermGroups(title, requiredGroups);
}

export function filterReason(offer: Offer, cfg: PilotConfig, priceHistory: number[] = []): string | null {
  if (BLOCKED_ITEM_IDS.has(offer.itemId)) return 'item retirado por ordem de Fábio (bloqueado)';
  // Piso efetivo: o geral, salvo a exceção única do LED de tubo
  // (Fábio, 2026-12-25) — ver priceFloorExceptionApplies.
  const minPrice = effectiveMinPrice(offer, cfg);
  if (offer.price < minPrice || offer.price > cfg.maxPrice) {
    return `preço R$ ${offer.price.toFixed(2)} fora da faixa R$ ${minPrice}–R$ ${cfg.maxPrice}`;
  }
  // Produto validado por perfil grande (Fábio, 2026-12-16): a validação
  // deles substitui nota/pontuação e vendas exibidas; desconto entra
  // quando houver, sem inventar. Preço/ticket, link, anti-repetição e
  // segurança continuam valendo.
  const outlier = offer.validated && (offer.validatedTier === 'outlier' || offer.validatedTier === 'provavel');
  const recent = offer.validated && offer.validatedTier === 'recent';
  // Exceção nichos profundos (Fábio, 2026-12-24): desconto 15%–piso com
  // prova forte (500+ vendas, nota ≥ piso) não corta — ver
  // deepNicheExceptionNote. Dormente enquanto o piso geral for 10%
  // (ordem do Fábio 2026-12-24 13:31). Qualquer outro motivo corta.
  if (!outlier && offer.discountPct < cfg.minDiscountPct && !deepNicheExceptionNote(offer, cfg)) {
    return `desconto ${offer.discountPct}% abaixo do mínimo ${cfg.minDiscountPct}%`;
  }
  if (!outlier && !recent && offer.rating < cfg.minRating) return `avaliação ${offer.rating} abaixo de ${cfg.minRating}`;
  if (!outlier && !recent && offer.sold < effectiveMinSold(offer, cfg)) return `vendas ${offer.sold} abaixo de ${effectiveMinSold(offer, cfg)}`;
  // Piso de vendas PRÓPRIO do validado (Fábio, 2026-12-24): quando a
  // entrada/dispatch declara validatedMinSold > 0, nem a camada
  // outlier/recente dispensa — foi assim que a base de silicone de
  // 3 vendas postou no lugar do kit fiel de 156 vendas.
  if (offer.validated && cfg.validatedMinSold > 0 && offer.sold < cfg.validatedMinSold) {
    return `vendas ${offer.sold} abaixo do mínimo do validado ${cfg.validatedMinSold}`;
  }
  if (!offer.affiliateUrl) return 'sem URL de afiliado';
  // Anti-lojinha (2026-12-14, Fábio): commodity de reposição genérica
  // (saco de lixo, tira-manchas, faixa de cabelo, pasta, tampa...) não
  // é achadinho diferenciado, por mais que venda — fora sempre.
  if (offer.sourceDetail !== 'manual' && isCommodityTitle(offer.title)) return 'commodity de lojinha (não é achadinho diferenciado)';
  // Ticket baixo só entra se for gadget diferenciado (termo uau no
  // título: mixer elétrico, magnético, LED...). Barato genérico, fora.
  // Exceção: carona fiel (outlier/recente) — curadoria do perfil grande
  // + reação do público substituem o uau, inclusive em produto comum.
  if (offer.sourceDetail !== 'manual' && !outlier && !recent && offer.price < 25 && wowTermHits(offer.title) === 0) {
    return `ticket R$ ${offer.price.toFixed(2)} sem diferencial (abaixo de R$ 25 exige gadget/uau)`;
  }
  // Diferencial (Fábio, 2026-12-21): produto batido/genérico sem
  // novidade, benefício ou demonstração não entra — exige sinais
  // fortes em 2 categorias (3 em mecanismo batido). Vale também para
  // a fila herdada, relida por este filtro a cada ciclo.
  const diff = differentialReason({ ...offer, priceHistory });
  if (diff) return diff;
  const marginal = marginalQualityReason({ ...offer, priceHistory });
  if (marginal) return marginal;
  return null;
}

async function refreshChannelMembers(
  state: PilotState,
  cfg: PilotConfig,
  dryRun: boolean,
  now: Date,
  log: (msg: string) => void,
): Promise<void> {
  if (dryRun || cfg.telegramBotToken === '' || cfg.telegramChatId === '') return;
  try {
    const count = await getChatMemberCount(cfg.telegramBotToken, cfg.telegramChatId);
    // Medição por entrada real: loga antes → depois e o delta, e grava
    // a mudança no histórico do estado (channelMembersHistory).
    const { before, after, delta } = recordChannelMembers(state, count, now.toISOString());
    if (before === null) {
      log(`[piloto] Inscritos do canal: ${after} (primeira leitura registrada).`);
    } else if (delta !== 0) {
      log(`[piloto] Inscritos do canal: ${before} -> ${after} (${delta > 0 ? '+' : ''}${delta} entrada(s)/saída(s) desde a última leitura).`);
    } else {
      log(`[piloto] Inscritos do canal: ${after} (sem mudança).`);
    }
  } catch (err) {
    log(`[piloto] Não consegui ler inscritos do canal: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * ALERTA DE PAUSA AUTOMÁTICA (2026-12-14): pausa automática nunca pode
 * ser silenciosa — o robô pausou em 12/12 e 13/12 sem ninguém saber e o
 * canal ficou ~1 dia sem postar. Na transição para pausado, avisa cada
 * admin (TELEGRAM_ADMIN_IDS) na hora, pelo próprio bot.
 */
export async function alertAutoPause(
  cfg: PilotConfig,
  dryRun: boolean,
  reason: string,
  failures: number,
  log: (msg: string) => void,
  alertSender?: (adminId: string, text: string) => Promise<void>,
): Promise<void> {
  const text =
    `⚠️ <b>Zappa: robô de ofertas PAUSOU sozinho</b>\n` +
    `Motivo: ${reason}\nFalhas consecutivas: ${failures}.\n` +
    `O canal @zappaoficial parou de postar. Para retomar: /agora no bot ou despausar o estado.`;
  if (cfg.telegramAdminIds.length === 0) {
    log('[piloto] ALERTA: pausa automática sem TELEGRAM_ADMIN_IDS — ninguém avisado!');
    return;
  }
  for (const adminId of cfg.telegramAdminIds) {
    try {
      if (alertSender) await alertSender(adminId, text);
      else if (!dryRun && cfg.telegramBotToken) await sendText(cfg.telegramBotToken, adminId, text);
      else log(`[piloto] [dry-run] alerta de pausa para admin ${adminId}: ${text.slice(0, 100)}…`);
      log(`[piloto] Alerta de pausa automática enviado ao admin ${adminId}.`);
    } catch (err) {
      log(`[piloto] Falha ao alertar admin ${adminId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

export const DEFAULT_INBOX_PATH = resolve('data/validated-inbox.json');

/**
 * Motivos de TEMPO/CAPACIDADE (correção 2026-12-30, destrave dos
 * validados): cota do dia, teto de fila/mecanismo/categoria e cooldown
 * NÃO são rejeição do produto — são o portão dizendo "agora não".
 * Em 25–26/12 eles viraram `discarded` PERMANENTE e mataram caronas
 * fortes (copo automotivo por cota; piscina por teto de fila de
 * 'outros'; desincrustante e esterilizador por erro transitório da
 * API). Desfecho com um destes motivos — ou erro da busca — mantém a
 * entrada 'pending' para nova tentativa; o bloqueio é reavaliado a
 * cada ciclo, sem afrouxar nenhum portão.
 */
const RETRYABLE_INBOX_REASON_PREFIXES = [
  'limite de caronas validadas',
  'limite zona provável-bom',
  'limite Shopee Vídeos',
  'cota expansão fase 5',
  'fila: ',
  'teto ',
  'cooldown ',
] as const;

/** O desfecho do consumo é repetível (tempo/capacidade/erro), não mérito? */
export function isRetryableInboxOutcome(outcome: string): boolean {
  if (outcome.startsWith('erro na busca:')) return true;
  const reason = outcome.startsWith('nenhum candidato passou: ')
    ? outcome.slice('nenhum candidato passou: '.length)
    : outcome;
  return RETRYABLE_INBOX_REASON_PREFIXES.some((p) => reason.startsWith(p));
}

/**
 * Auditoria 2026-12-23 (§9.1/P0): consumo AUTOMÁTICO do inbox de
 * carona pelo próprio ciclo — sem workflow_dispatch manual. Até 2
 * entradas por ciclo; cada uma roda a MESMA classificação, filtros,
 * limites e dedup do dispatch validado. Entrada consumida ganha
 * status/outcome; desfecho repetível (erro/cota/teto/cooldown) NÃO
 * consome — a entrada segue pending (correção 2026-12-30). Em
 * dry-run, não persiste.
 */
export async function processValidatedInbox(args: {
  cfg: PilotConfig;
  client: { searchOffers(keyword: string, page?: number, limit?: number): Promise<Offer[]> };
  state: PilotState;
  now: Date;
  log: (msg: string) => void;
  inboxPath: string;
  dryRun: boolean;
}): Promise<number> {
  const { cfg, client, state, now, log, inboxPath, dryRun } = args;
  const entries = loadValidatedInbox(inboxPath);
  const pending = pendingInboxEntries(entries);
  if (pending.length === 0) return 0;
  let changed = false;
  let queuedCount = 0;
  for (const entry of pending.slice(0, 2)) {
    const vcfg = inboxEntryToConfig(cfg, entry);
    let outcome = '';
    try {
      const offers = await client.searchOffers(entry.searchKeyword, 1, 50);
      const candidates = offers.filter((o) => isValidatedCandidateTitle(o.title, vcfg.validatedTerms, vcfg.validatedRequiredTerms));
      if (candidates.length === 0) {
        outcome = 'sem anúncio com termos de fidelidade na busca';
      } else {
        const assessments = new Map(candidates.map((o) => [o.itemId, assessValidatedCandidate(vcfg, o)]));
        const faithful = candidates.filter((o) => assessments.get(o.itemId)?.eligibleForValidatedPriority);
        const listings = compareListings(faithful.length ? faithful : candidates);
        const sorted = [...candidates].sort((a, b) =>
          Number(assessments.get(b.itemId)?.eligibleForValidatedPriority ?? false) -
          Number(assessments.get(a.itemId)?.eligibleForValidatedPriority ?? false) ||
          (listings.get(b.itemId)?.score ?? 0) - (listings.get(a.itemId)?.score ?? 0) ||
          (assessments.get(b.itemId)?.score ?? 0) - (assessments.get(a.itemId)?.score ?? 0));
        const postedTitles = Object.entries(state.posted)
          .filter(([, p]) => typeof p.title === 'string' && p.title !== '')
          .map(([itemId, p]) => ({ itemId, title: p.title as string, postedAt: p.postedAt }));
        let accepted: Offer | null = null;
        let lastReason = 'sem candidato avaliado';
        for (const raw of sorted.slice(0, 5)) {
          if (state.queue.some((q) => q.itemId === raw.itemId)) { lastReason = 'já na fila'; continue; }
          const identification = assessments.get(raw.itemId);
          const tier = classifyValidatedTier(vcfg, now, identification);
          const momentum = validatedMomentum(vcfg, now);
          const scored = enrichOffer({
            ...raw,
            validated: tier !== 'adjacent', validatedTier: tier,
            validatedPlays: vcfg.validatedPlays || undefined,
            validatedComments: vcfg.validatedComments || undefined,
            validatedEntryId: entry.id,
            validatedProductKey: entry.productKey || undefined,
            validatedCuratedProfile: isCuratedReference(vcfg) || undefined,
            referenceProfile: vcfg.referenceProfile || undefined,
            referencePostUrl: vcfg.referencePostUrl || undefined,
            fidelity: { form: vcfg.validatedForm, mechanism: vcfg.validatedMechanism, imageDescription: vcfg.validatedImageDescription },
            identification, listingComparison: listings.get(raw.itemId),
            referencePublishedAt: vcfg.validatedPublishedAt || undefined,
            referenceSnapshotAt: momentum?.snapshotAt,
            referencePreviousPlays: vcfg.validatedPreviousPlays || undefined,
            referencePreviousComments: vcfg.validatedPreviousComments || undefined,
            referencePreviousSnapshotAt: vcfg.validatedPreviousSnapshotAt || undefined,
            validatedAgeHours: momentum?.ageHours, validatedPlaysPerHour: momentum?.playsPerHour,
            validatedCommentsPerHour: momentum?.commentsPerHour,
            validatedIntervalPlaysPerHour: momentum?.intervalPlaysPerHour,
            validatedIntervalCommentsPerHour: momentum?.intervalCommentsPerHour,
            validatedImpulseRatio: momentum?.impulseRatio,
            validatedMomentumScore: momentum?.momentumScore,
            discoverySource: vcfg.validatedSource,
            videoDemonstrated: vcfg.videoDemonstrated,
            videoSales: vcfg.videoSales || undefined, videoCreators: vcfg.videoCreators || undefined,
          }, state, now);
          const queueTitles = state.queue.map((o) => ({ itemId: o.itemId, title: o.title, postedAt: now.toISOString() }));
          const reason = filterReason(scored, vcfg, priceHistoryFor(state, scored))
            ?? (scored.score < minScoreFor(scored, vcfg) ? `score ${scored.score} abaixo de ${minScoreFor(scored, vcfg)}` : null)
            ?? (opportunityEliminates(scored) ? 'oportunidade E eliminada' : null)
            ?? coreClassGateReason(scored)
            ?? validatedLimitReason(scored, state, state.queue, now)
            ?? dedupReason(scored, state, [...postedTitles, ...queueTitles], vcfg.dedupDays, now, { queue: state.queue });
          if (reason) { lastReason = reason; continue; }
          accepted = scored;
          break;
        }
        if (accepted) {
          state.queue = enqueue(state.queue, [accepted]);
          recordPrice(state, accepted.itemId, accepted.price, now.toISOString());
          queuedCount += 1;
          outcome = `enfileirado item ${accepted.itemId} camada ${accepted.validatedTier ?? 'sem'}`;
          log(`[piloto] Carona do inbox enfileirada prioritária: "${accepted.title.slice(0, 80)}" | R$ ${accepted.price.toFixed(2)} | camada ${accepted.validatedTier} | item ${accepted.itemId}.`);
        } else {
          outcome = `nenhum candidato passou: ${lastReason}`;
        }
      }
    } catch (err) {
      outcome = `erro na busca: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (outcome.startsWith('enfileirado')) {
      entry.status = 'queued';
      entry.outcome = outcome;
      entry.consumedAt = now.toISOString();
      log(`[piloto] Inbox de carona: "${entry.id}" -> ${outcome}.`);
    } else if (isRetryableInboxOutcome(outcome)) {
      // Bloqueio de tempo/capacidade ou erro transitório: NÃO é
      // rejeição — a entrada fica pending e o portão é reavaliado
      // no próximo ciclo (correção 2026-12-30).
      entry.status = 'pending';
      entry.lastOutcome = outcome;
      entry.lastAttemptAt = now.toISOString();
      entry.attempts = (entry.attempts ?? 0) + 1;
      delete entry.consumedAt;
      log(`[piloto] Inbox de carona: "${entry.id}" segurada para nova tentativa -> ${outcome} (tentativa ${entry.attempts}).`);
    } else {
      entry.status = 'discarded';
      entry.outcome = outcome;
      entry.consumedAt = now.toISOString();
      log(`[piloto] Inbox de carona: "${entry.id}" -> ${outcome}.`);
    }
    changed = true;
  }
  if (changed && !dryRun) {
    try { saveValidatedInbox(inboxPath, entries); } catch { /* inbox ilegível não para o ciclo */ }
  }
  return queuedCount;
}

export async function runCycle(opts: RunCycleOptions = {}): Promise<RunCycleResult> {
  const log = opts.log ?? ((msg: string) => console.log(msg));
  const cfg = opts.cfg ?? defaultConfig;
  const dryRun = opts.dryRun ?? cfg.dryRun;
  const statePath = opts.statePath ?? DEFAULT_STATE_PATH;
  const keywordsPath = opts.keywordsPath ?? DEFAULT_KEYWORDS_PATH;
  const manualLinksPath = opts.manualLinksPath ?? DEFAULT_MANUAL_LINKS_PATH;
  // "Agora" injetável (testes usam relógio simulado); produção usa o relógio real.
  const now = opts.now ?? new Date();

  const state = loadState(statePath);
  resetDailyCounterIfNeeded(state, now);
  {
    const before = state.queue.length;
    state.queue = state.queue.filter(o => {
      if (!isQueueExpired(o, now)) return true;
      log(`[piloto] TTL da fila: "${o.title.slice(0,50)}" removida (${Math.floor(queueAgeHours(o,now))}h > 72h; achadinho velho volta para busca).`);
      return false;
    });
    if (state.queue.length < before) log(`[piloto] ${before-state.queue.length} item(ns) expirado(s) removido(s) da fila.`);
    state.queue = state.queue.map(o => enrichOffer(o, state, now));
  }
  // Fila limpa pela regra anti-repetição enrijecida: nada na fila pode
  // ser similar a post dos últimos 7 dias nem a outro item da fila.
  {
    const pruned = pruneDuplicateQueue(state.queue, state, cfg.dedupDays, now,
      (o) => isRepostEligible(o, state, cfg, now));
    if (pruned.removed.length > 0) {
      log(`[piloto] Dedup enrijecido removeu ${pruned.removed.length} duplicata(s) da fila: ${pruned.removed.map((o) => `"${o.title.slice(0, 50)}"`).join(', ')}.`);
      state.queue = pruned.queue;
    }
  }
  // Fila herdada passa pelo critério ATUAL: item enfileirado sob regra
  // antiga (commodity/ticket baixo genérico) não posta só porque já
  // estava na fila quando a regra apertou (2026-12-14).
  {
    const before = state.queue.length;
    state.queue = state.queue.filter((o) => {
      if (o.sourceDetail === 'manual' || o.price <= 0) return true; // manual sem preço validado fica (nunca posta assim)
      const reason = coreClassGateReason(o) ?? occasionDateGateReason(o, now) ?? filterReason(o, cfg, priceHistoryFor(state,o)) ??
        (o.score < minScoreFor(o,cfg) ? `score separado ${o.score} abaixo de ${minScoreFor(o,cfg)}` : null);
      if (reason) log(`[piloto] Fila limpa pelo critério atual: "${o.title.slice(0, 50)}" (${reason}).`);
      return !reason;
    });
    if (state.queue.length < before) log(`[piloto] ${before - state.queue.length} item(ns) removido(s) da fila pelo critério atual.`);
  }
  const result: RunCycleResult = {
    keyword: '',
    found: 0,
    filtered: 0,
    queued: 0,
    posted: 0,
    discarded: 0,
    dryRun,
    paused: state.paused,
    failures: state.failures,
    at: now.toISOString(),
  };

  if (state.paused) {
    log('[piloto] Pausado — nenhuma coleta neste ciclo. Use /agora ou intervenção manual para retomar.');
    await refreshChannelMembers(state, cfg, dryRun, now, log);
    state.lastRunAt = now.toISOString();
    saveState(state, statePath);
    return result;
  }

  const keywords = loadKeywords(keywordsPath);
  const keyword = opts.keyword ?? pickKeyword(keywords, state.postsToday.count, now);
  result.keyword = keyword;

  const client = opts.client ?? new ShopeeClient(cfg);

  // Sequência de keywords do abastecimento: começa na do rodízio e gira
  // pela lista. Keyword forçada (dispatch manual/teste) = só ela.
  const coreKeywords = keywords.filter(k => !(OCCASION_KEYWORDS as readonly string[]).includes(k));
  const rotation = coreKeywords.length ? coreKeywords : keywords;
  const startIdx = Math.max(0, rotation.indexOf(keyword));
  let keywordSequence = opts.keyword
    ? [keyword]
    : rotation.length > 0
      ? buildDiscoverySequence(rotation, startIdx, Math.floor(now.getTime() / 900000))
      : [keyword];
  const recentPostedLanes = Object.values(state.posted).sort((a,b)=>b.postedAt.localeCompare(a.postedAt)).slice(0,20)
    .map(p => ({ discoveryLane: p.discoveryLane ?? 'core' as const, opportunity: p.opportunity }));
  const occasionDeficit = recentPostedLanes.filter(p=>p.discoveryLane==='occasion').length < 2 &&
    !state.queue.some(o=>discoveryLaneOf(o)==='occasion');
  if (!opts.keyword) {
    // Não gastar tentativa em mecanismo/categoria já no teto.
    const uncapped = keywordSequence.filter(kw => !mechanismCapReason({ keyword: kw, category: kw, title: kw }, state, now));
    if (uncapped.length >= 4) keywordSequence = uncapped;
  }
  if (!opts.keyword && occasionDeficit) {
    const occasion = occasionKeywordsForDate(now)[now.getHours() % 2];
    keywordSequence = [...keywordSequence.slice(0,3), occasion, ...keywordSequence.slice(3)];
  }
  if (!opts.keyword && cfg.validatedProduct) {
    // Carona validada busca só o produto fiel: sem feeds amplos.
    keywordSequence = keywordSequence.filter(kw => !kw.startsWith('__feed__:'));
  }
  const postableCount = (): number => {
    const { blockedCategories } = diversitySets(state, now);
    return state.queue.filter((o) => !blockedCategories.has(mechanismOf(o)) && !blockedCategories.has(`ampla:${broadCategoryOf(o)}`)).length;
  };

  // Dedup/diversidade acumulam entre as keywords do mesmo ciclo.
  const postedTitles = Object.entries(state.posted)
    .filter(([,p]) => typeof p.title === 'string' && p.title !== '')
    .map(([itemId,p]) => ({ itemId, title: p.title as string, postedAt: p.postedAt }));
  // Fila entra no dedup com postedAt=agora: item na fila NUNCA expira
  // da janela (antes usava lastCheckedAt e um item velho na fila podia
  // deixar passar um similar novo — regra enrijecida 2026-12-14).
  const queuedTitles = state.queue.map((o) => ({ itemId:o.itemId, title: o.title, postedAt: now.toISOString() }));
  const batchTitles = [...postedTitles, ...queuedTitles];
  const queuedItemIds = new Set(state.queue.map((o) => o.itemId));
  let transientSearchErrors = 0;

  // Inbox automático de carona (auditoria 2026-12-23 §9.1): o ciclo
  // consome data/validated-inbox.json ANTES de girar feeds/keywords —
  // carona é a estratégia principal, não preenchimento. Ciclo de
  // dispatch validado dedicado (cfg.validatedProduct) não consome.
  if (!cfg.validatedProduct && hasShopeeCredentials(cfg)) {
    const inboxQueued = await processValidatedInbox({
      cfg, client, state, now, log,
      inboxPath: opts.inboxPath ?? DEFAULT_INBOX_PATH,
      dryRun,
    });
    if (inboxQueued > 0) {
      result.queued += inboxQueued;
      for (const o of state.queue) {
        queuedItemIds.add(o.itemId);
        batchTitles.push({ itemId: o.itemId, title: o.title, postedAt: now.toISOString() });
      }
    }
  }

  for (let attempt = 0; attempt < Math.min(MAX_KEYWORD_ATTEMPTS, keywordSequence.length); attempt++) {
    if (attempt > 0 && postableCount() >= TARGET_POSTABLE_QUEUE && !(occasionDeficit && attempt < 3)) break;
    const rawKw = keywordSequence[attempt];
    const kw = rawKw.startsWith('__feed__:') ? DISCOVERY_FEEDS[Number(rawKw.split(':')[1]) % DISCOVERY_FEEDS.length].label : rawKw;
    if (attempt > 0) {
      log(`[piloto] Abastecimento: fila postável=${postableCount()} (meta ${TARGET_POSTABLE_QUEUE}) — tentando keyword "${kw}".`);
    }
    let offers: Offer[] = [];

    // 1. Coleta via Open API (ou modo manual se não houver credenciais).
    if (hasShopeeCredentials(cfg)) {
      const feed = rawKw.startsWith('__feed__:') ? DISCOVERY_FEEDS[Number(rawKw.split(':')[1]) % DISCOVERY_FEEDS.length] : null;
      const basePages = Math.max(postableCount() < 2 ? 2 : 1, Math.min(5, cfg.shopeeSearchPages || 1));
      // Feed rendeu 4/4 enfileiradas e keyword 0 (run 50874706871):
      // feed pagina fundo, keyword no máximo 2 páginas (a 3ª só
      // acumulava rejeição por piso e erro transitório da API).
      const pages = feed ? Math.min(6, basePages + 3) : Math.min(2, basePages);
      const searchKeyword = feed ? '' : kw;
      const searchLabel = feed ? feed.label : kw;
      const seenIds = new Set<string>();
      for (let page = 1; page <= pages; page++) {
        try {
          const variant = feed ?? searchVariantForAttempt(attempt, Math.floor(now.getTime() / 900000));
          const pageOffers = await client.searchOffers(searchKeyword, page, 50, variant.listType, variant.sortType, searchLabel);
          transientSearchErrors = 0; // sucesso quebra a sequência: erro intermitente não encerra abastecimento
          if (page === 1 && state.failures > 0) state.failures = 0;
          log(`[piloto] Shopee: ${pageOffers.length} ofertas para "${searchLabel}" (página ${page}/${pages}, listType=${variant.listType}, sortType=${variant.sortType}).`);
          for (const o of pageOffers) {
            if (!seenIds.has(o.itemId)) {
              seenIds.add(o.itemId);
              offers.push(o);
            }
          }
          if (pageOffers.length < 50) break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (page === 1) {
            log(`[piloto] ERRO na busca Shopee ("${kw}"): ${msg}`);
            // Erro transitório da Shopee ([10000]) NÃO pausa o robô
            // (2026-12-14: pausar por instabilidade da API é o canal parar
            // sozinho — proibido). Só falha não transitória conta para a
            // pausa automática, e só dentro da janela.
            if (isTransientShopeeError(err)) {
              transientSearchErrors += 1;
            } else {
              if (isWithinWindow(cfg, now) && recordFailure(state, cfg)) {
                await alertAutoPause(cfg, dryRun, `busca Shopee falhando (${msg.slice(0, 160)})`, state.failures, log, opts.alertSender);
              }
              // Erro não transitório (auth/parâmetro) repete em toda
              // keyword: não adianta girar o abastecimento neste ciclo.
              transientSearchErrors = 99;
            }
          } else {
            log(`[piloto] ERRO na busca Shopee (página ${page}): ${msg} — segue com ${offers.length} oferta(s) das páginas anteriores.`);
          }
        }
      }
    } else if (attempt === 0) {
      log('[piloto] Sem credenciais Shopee (SHOPEE_APP_ID/SHOPEE_APP_SECRET) — modo manual.');
    }

    // 2. Links manuais entram no mesmo pipeline (só na 1ª keyword).
    if (attempt === 0) {
      const manualOffers = loadManualOffers(manualLinksPath, now);
      if (manualOffers.length > 0) {
        log(`[piloto] Manual: ${manualOffers.length} link(s) em data/manual-links.json.`);
        const seen = new Set(offers.map((o) => o.itemId));
        for (const m of manualOffers) {
          if (!seen.has(m.itemId)) offers.push(m);
        }
      }
    }

    result.found += offers.length;

    // 3. Filtro + score + dedup + enfileiramento (regras inalteradas).
    const toQueue: Offer[] = [];
    // Carona validada: só anúncios fiéis ao produto, melhor primeiro
    // (desconto, comissão, preço razoável) e no máximo 1 por ciclo.
    const validatedAssessments = new Map<string, IdentificationAssessment>();
    const validatedListings = new Map<string, ReturnType<typeof compareListings> extends Map<string, infer T> ? T : never>();
    if (cfg.validatedProduct) {
      const candidates = offers.filter((o) => isValidatedCandidateTitle(o.title, cfg.validatedTerms, cfg.validatedRequiredTerms));
      for (const o of candidates) validatedAssessments.set(o.itemId, assessValidatedCandidate(cfg, o));
      const faithful = candidates.filter(o => validatedAssessments.get(o.itemId)?.eligibleForValidatedPriority);
      // Anúncio superior só compara fiéis entre si; se nenhum é fiel,
      // compara adjacentes como candidatos comuns, sem prioridade.
      for (const [itemId, comparison] of compareListings(faithful.length ? faithful : candidates)) {
        validatedListings.set(itemId, comparison);
      }
      if (candidates.length) {
        const top = [...candidates].sort((a,b) =>
          Number(validatedAssessments.get(b.itemId)?.eligibleForValidatedPriority ?? false) -
          Number(validatedAssessments.get(a.itemId)?.eligibleForValidatedPriority ?? false) ||
          (validatedListings.get(b.itemId)?.score ?? 0) - (validatedListings.get(a.itemId)?.score ?? 0))[0];
        const assessment = validatedAssessments.get(top.itemId);
        const comparison = validatedListings.get(top.itemId);
        log(`[piloto] Radar fase 2: ${candidates.length} anúncio(s) avaliado(s), ${faithful.length} fiel(is) forte/confirmado; melhor item ${top.itemId} identificação=${assessment?.level}/${assessment?.score} anúncio=${comparison?.score}/100 completude=${comparison?.dataCompleteness}% faltam=${comparison?.missingFields.join(',') || 'nada'}.`);
      }
    }
    const orderedOffers = cfg.validatedProduct
      ? [...offers]
          .filter((o) => isValidatedCandidateTitle(o.title, cfg.validatedTerms, cfg.validatedRequiredTerms))
          .sort((a, b) =>
            Number(validatedAssessments.get(b.itemId)?.eligibleForValidatedPriority ?? false) -
            Number(validatedAssessments.get(a.itemId)?.eligibleForValidatedPriority ?? false) ||
            (validatedListings.get(b.itemId)?.score ?? 0) - (validatedListings.get(a.itemId)?.score ?? 0) ||
            (validatedAssessments.get(b.itemId)?.score ?? 0) - (validatedAssessments.get(a.itemId)?.score ?? 0))
      : [...offers].sort((a,b) =>
          Number(b.rating>=cfg.minRating && b.sold>=cfg.minSold && b.discountPct>=cfg.minDiscountPct) -
          Number(a.rating>=cfg.minRating && a.sold>=cfg.minSold && a.discountPct>=cfg.minDiscountPct) ||
          Math.log10(b.sold+1)-Math.log10(a.sold+1) || b.discountPct-a.discountPct || b.rating-a.rating || b.commission-a.commission);
    let validatedQueued = 0;
    const rejection = new Map<string, number>();
    const reject = (reason: string) => rejection.set(reason, (rejection.get(reason) ?? 0) + 1);
    for (const raw of orderedOffers) {
      if (queuedItemIds.has(raw.itemId)) {
        // Revalidação de item já na fila: atualiza preço/desconto/
        // estoque implícito da API sem resetar o TTL da descoberta.
        const existing = state.queue.find(o=>o.itemId===raw.itemId);
        if (existing) {
          const refreshed = enrichOffer({ ...raw, firstSeenAt: existing.firstSeenAt,
            validated: existing.validated, validatedTier: existing.validatedTier,
            validatedEntryId: existing.validatedEntryId, validatedProductKey: existing.validatedProductKey,
            validatedPlays: existing.validatedPlays, validatedComments: existing.validatedComments,
            validatedCuratedProfile: existing.validatedCuratedProfile,
            referenceProfile: existing.referenceProfile, referencePostUrl: existing.referencePostUrl,
            referencePublishedAt: existing.referencePublishedAt, referenceSnapshotAt: existing.referenceSnapshotAt,
            referencePreviousPlays: existing.referencePreviousPlays, referencePreviousComments: existing.referencePreviousComments,
            referencePreviousSnapshotAt: existing.referencePreviousSnapshotAt,
            validatedAgeHours: existing.validatedAgeHours, validatedPlaysPerHour: existing.validatedPlaysPerHour,
            validatedCommentsPerHour: existing.validatedCommentsPerHour,
            validatedIntervalPlaysPerHour: existing.validatedIntervalPlaysPerHour,
            validatedIntervalCommentsPerHour: existing.validatedIntervalCommentsPerHour,
            validatedImpulseRatio: existing.validatedImpulseRatio,
            validatedMomentumScore: existing.validatedMomentumScore,
            fidelity: existing.fidelity, discoverySource: existing.discoverySource,
            videoDemonstrated: existing.videoDemonstrated, videoSales: existing.videoSales,
            videoCreators: existing.videoCreators, expansionSourceId: existing.expansionSourceId, expansionPlatform: existing.expansionPlatform, expansionSourceStatus: existing.expansionSourceStatus, expansionNeed: existing.expansionNeed, expansionSignal: existing.expansionSignal, discoveryLane: existing.discoveryLane, radarSourceScore: existing.radarSourceScore, radarSourceRole: existing.radarSourceRole, radarCommentIntentScore: existing.radarCommentIntentScore, radarPurchaseIntentRate: existing.radarPurchaseIntentRate, radarDissemination: existing.radarDissemination, competition: existing.competition, metaAdSignal: existing.metaAdSignal, identification: existing.identification, listingComparison: existing.listingComparison }, state, now);
          if (filterReason(refreshed,cfg,priceHistoryFor(state,refreshed)) || refreshed.score < minScoreFor(refreshed,cfg)) {
            state.queue = state.queue.filter(o=>o.itemId!==raw.itemId); queuedItemIds.delete(raw.itemId);
            log(`[piloto] Revalidação removeu da fila: "${existing.title.slice(0,50)}".`);
          } else {
            state.queue = state.queue.map(o=>o.itemId===raw.itemId?refreshed:o);
            if (refreshed.price !== existing.price) recordPrice(state, raw.itemId, refreshed.price, now.toISOString());
          }
        }
        reject('já na fila/revalidado'); result.filtered += 1; continue;
      }
      if (cfg.validatedProduct && validatedQueued >= 1) { reject('validado já enfileirado no ciclo'); result.filtered += 1; continue; }
      const identification = cfg.validatedProduct ? validatedAssessments.get(raw.itemId) : undefined;
      const tier = cfg.validatedProduct ? classifyValidatedTier(cfg, now, identification) : raw.validatedTier;
      const momentum = cfg.validatedProduct ? validatedMomentum(cfg, now) : undefined;
      const expansionSource = cfg.validatedProduct ? expansionSourceForConfig(cfg) : undefined;
      const expansionStatus = cfg.validatedProduct && isExpansionPlatform(cfg.validatedSource)
        ? expansionStatusForConfig(cfg, state) : undefined;
      const expansionSignal = cfg.validatedProduct && isExpansionPlatform(cfg.validatedSource)
        ? expansionAssessmentForConfig(cfg, now, identification, state) : undefined;
      const expansionNeed = cfg.validatedExpansionNeed ||
        classifyTrendNeed(`${cfg.validatedReferenceTitle} ${raw.title} ${cfg.referenceProfile}`)?.id;
      const scored: Offer = enrichOffer(cfg.validatedProduct
        ? { ...raw, validated: tier !== 'adjacent', validatedTier: tier, validatedPlays: cfg.validatedPlays || undefined,
            validatedComments: cfg.validatedComments || undefined,
            validatedEntryId: cfg.validatedEntryId || undefined,
            validatedProductKey: cfg.validatedProductKey || undefined,
            validatedCuratedProfile: isCuratedReference(cfg) || undefined,
            referenceProfile: cfg.referenceProfile || undefined,
            referencePostUrl: cfg.referencePostUrl || undefined,
            fidelity: { form: cfg.validatedForm, mechanism: cfg.validatedMechanism, imageDescription: cfg.validatedImageDescription },
            identification, listingComparison: validatedListings.get(raw.itemId),
            referencePublishedAt: cfg.validatedPublishedAt || undefined,
            referenceSnapshotAt: momentum?.snapshotAt,
            referencePreviousPlays: cfg.validatedPreviousPlays || undefined,
            referencePreviousComments: cfg.validatedPreviousComments || undefined,
            referencePreviousSnapshotAt: cfg.validatedPreviousSnapshotAt || undefined,
            validatedAgeHours: momentum?.ageHours, validatedPlaysPerHour: momentum?.playsPerHour,
            validatedCommentsPerHour: momentum?.commentsPerHour,
            validatedIntervalPlaysPerHour: momentum?.intervalPlaysPerHour,
            validatedIntervalCommentsPerHour: momentum?.intervalCommentsPerHour,
            validatedImpulseRatio: momentum?.impulseRatio,
            validatedMomentumScore: momentum?.momentumScore,
            radarSourceScore: expansionSource
              ? expansionSourceScore(expansionSource, { commentIntent: summarizeCommentIntent(cfg.validatedCommentSamples).sample ? summarizeCommentIntent(cfg.validatedCommentSamples).score / 100 : undefined }, expansionStatus).total
              : sourceByHandle(cfg.referenceProfile) ? sourceScore(sourceByHandle(cfg.referenceProfile)!, { commentIntent: summarizeCommentIntent(cfg.validatedCommentSamples).sample ? summarizeCommentIntent(cfg.validatedCommentSamples).score / 100 : undefined }).total : undefined,
            radarSourceRole: expansionSource?.role ?? sourceByHandle(cfg.referenceProfile)?.role,
            radarCommentIntentScore: summarizeCommentIntent(cfg.validatedCommentSamples).sample ? summarizeCommentIntent(cfg.validatedCommentSamples).score : undefined,
            radarPurchaseIntentRate: summarizeCommentIntent(cfg.validatedCommentSamples).sample ? summarizeCommentIntent(cfg.validatedCommentSamples).purchaseIntentRate : undefined,
            radarDissemination: cfg.validatedProductKey ? analyzeDissemination(cfg.validatedProductKey, parseRadarObservations(cfg.validatedObservationsJson), now) ?? undefined : undefined,
            competition: parseCompetitionMeasurement(cfg.validatedCompetitionJson) ? assessCompetition(parseCompetitionMeasurement(cfg.validatedCompetitionJson)!, now) : undefined,
            metaAdSignal: parseMetaAdMeasurement(cfg.validatedMetaAdJson) ? assessMetaAdSignal(parseMetaAdMeasurement(cfg.validatedMetaAdJson)!, now) : undefined,
            discoverySource: cfg.validatedSource, videoDemonstrated: cfg.videoDemonstrated,
            videoSales: cfg.videoSales || undefined, videoCreators: cfg.videoCreators || undefined,
            expansionSourceId: expansionSource?.id ?? (cfg.validatedExpansionSourceId || undefined),
            expansionPlatform: isExpansionPlatform(cfg.validatedSource) ? cfg.validatedSource : undefined,
            expansionSourceStatus: expansionStatus,
            expansionNeed: expansionNeed || undefined,
            expansionSignal }
        : raw, state, now);
      const fReason = filterReason(scored, cfg, priceHistoryFor(state,scored)); if (fReason) { reject(fReason.replace(/^(preço|ticket) R\$ [0-9.]+.*/, '$1 fora/sem diferencial').replace(/^(vendas|avaliação|desconto) [0-9.]+%?.*/, '$1 abaixo do piso').split(' (')[0].split(':')[0]); result.filtered += 1; continue; }
      if (scored.score < minScoreFor(scored,cfg)) { reject(`score abaixo de ${minScoreFor(scored,cfg)}`); result.filtered += 1; continue; }
      // Radar fase 3: E = eliminada (commodity/sem evidência mínima);
      // manual sem preço nunca posta, mas também não é eliminado aqui.
      // Carona fiel (validado outlier/recente + identificação forte/
      // confirmado) NÃO é eliminada pela classe E: a performance da
      // referência + fidelidade substituem nota/vendas/desconto/
      // diferencial que derrubam o total (caso kit gel 22/12: anúncio
      // fiel confirmado/90 eliminado por E). Commodity segue bloqueada
      // antes, em filterReason, para todos.
      if (opportunityEliminates(scored)) {
        reject('oportunidade E eliminada'); result.filtered += 1; continue;
      }
      const classGate = coreClassGateReason(scored);
      if (classGate) { reject(classGate); result.filtered += 1; continue; }
      const dateGate = occasionDateGateReason(scored, now);
      if (dateGate) { reject(dateGate); result.filtered += 1; continue; }
      const exploration = explorationQuotaReason(scored,
        [...recentPostedLanes, ...state.queue, ...toQueue], { postableQueue: postableCount() });
      if (exploration) { reject(exploration.split(':')[0]); log(`[piloto] ${exploration}: "${scored.title.slice(0,50)}".`); result.filtered += 1; continue; }
      const laneWindow = [...recentPostedLanes, ...state.queue, ...toQueue];
      const quota = discoveryQuotaReason(scored, laneWindow);
      if (quota) { reject(quota.split(':')[0]); log(`[piloto] ${quota}: "${scored.title.slice(0,50)}".`); result.filtered += 1; continue; }
      const vLimit = validatedLimitReason(scored, state, [...state.queue,...toQueue], now);
      if (vLimit) { reject(vLimit.split(':')[0]); log(`[piloto] ${vLimit}: "${scored.title.slice(0,50)}".`); result.filtered += 1; continue; }
      const feedCap = genericFeedCapReason(scored, state, [...state.queue,...toQueue], now);
      if (feedCap) { reject('feed genérico acima de 30% do dia'); log(`[piloto] ${feedCap}: "${scored.title.slice(0,50)}".`); result.filtered += 1; continue; }
      const repost = isRepostEligible(scored, state, cfg, now);
      // Sem isenção: repost só dispensa próprio item/título; mecanismo,
      // categoria ampla e tetos da fila bloqueiam inclusive validado.
      const block = dedupReason(scored, state, batchTitles, cfg.dedupDays, now, { allowRepostSameItem: repost, queue: [...state.queue, ...toQueue] });
      if (block) { reject(block.replace(/^itemId \d+.*/, 'item já postado').split(':')[0]); result.filtered += 1; continue; }
      if (repost) log(`[piloto] Repost por queda de preço: "${scored.title.slice(0, 60)}".`);
      toQueue.push(scored);
      if (scored.expansionSourceId) {
        state.expansionSourcePerformance ??= {};
        const perf = state.expansionSourcePerformance[scored.expansionSourceId] ?? {
          observations: 0, faithfulCandidates: 0, fidelityFailures: 0, strongSignals: 0,
        };
        const intent = summarizeCommentIntent(cfg.validatedCommentSamples);
        state.expansionSourcePerformance[scored.expansionSourceId] = {
          ...perf,
          observations: perf.observations + 1,
          faithfulCandidates: perf.faithfulCandidates + (scored.identification?.eligibleForValidatedPriority ? 1 : 0),
          fidelityFailures: perf.fidelityFailures + (scored.identification && !scored.identification.eligibleForValidatedPriority ? 1 : 0),
          strongSignals: perf.strongSignals + (scored.validatedTier === 'outlier' ? 1 : 0),
          ...(intent.sample ? { purchaseIntentRate: intent.purchaseIntentRate, negativeRate: intent.negativeRate } : {}),
          status: scored.expansionSourceStatus,
          lastObservedAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
        log(`[piloto] Radar fase 5: fonte ${scored.expansionPlatform}/${scored.expansionSourceId} status ${scored.expansionSourceStatus} necessidade ${scored.expansionNeed ?? 'sem'} teto ${scored.expansionSignal?.tierCap ?? 'sem'} (${(scored.expansionSignal?.reasons ?? []).join('; ')}).`);
      }
      recordPrice(state, scored.itemId, scored.price, scored.lastCheckedAt || now.toISOString());
      if (scored.validated) {
        validatedQueued += 1;
        const observations = parseRadarObservations(cfg.validatedObservationsJson);
        if (observations.length) {
          state.radarObservations ??= {};
          for (const obs of observations) {
            const list = state.radarObservations[obs.productKey] ?? [];
            if (!list.some(x => x.source === obs.source && x.postUrl === obs.postUrl && x.snapshotAt === obs.snapshotAt)) list.push(obs);
            state.radarObservations[obs.productKey] = list.slice(-100);
          }
        }
        log(`[piloto] Produto validado enfileirado prioritário: "${scored.title.slice(0, 80)}" | R$ ${scored.price.toFixed(2)} | desconto ${scored.discountPct}% | comissão R$ ${scored.commission.toFixed(2)} | item ${scored.itemId}.`);
      }
      queuedItemIds.add(scored.itemId);
      batchTitles.push({ itemId: scored.itemId, title: scored.title, postedAt: now.toISOString() });
    }

    if (rejection.size) log(`[piloto] Rejeições "${kw}": ${[...rejection.entries()].sort((a,b)=>b[1]-a[1]).map(([r,n])=>`${r}=${n}`).join('; ')}.`);
    // Exceção nichos profundos: registra no item (persiste na fila/estado)
    // e no log, para auditoria — ordem de Fábio, 2026-12-24.
    for (const q of toQueue) {
      const note = deepNicheExceptionNote(q, cfg);
      if (note) q.deepNicheException = note;
    }
    state.queue = enqueue(state.queue, toQueue);
    result.queued += toQueue.length;
    for (const q of toQueue) {
      log(`[piloto] Enfileirada: "${q.title.slice(0, 80)}" | R$ ${q.price.toFixed(2)} | desconto ${q.discountPct}% | nota ${q.rating} | vendidos ${q.sold} | score ${q.score} | oportunidade ${q.opportunity ? `${q.opportunity.classification}/${Math.round(q.opportunity.total)} ${q.opportunity.type} ${q.opportunity.exploration.mode}` : 'sem'} | mecanismo ${mechanismOf(q)} | item ${q.itemId} | fonte "${kw}"${q.deepNicheException ? ` | ${q.deepNicheException}` : ''}.`);
    }
    log(`[piloto] Fila: ${state.queue.length} oferta(s) (${postableCount()} postável(is)); ${toQueue.length} nova(s) de "${kw}".`);

    if (opts.keyword) break;
    if (transientSearchErrors >= 6) {
      log('[piloto] Abastecimento interrompido: API Shopee instável (6 erros transitórios consecutivos).');
      break;
    }
  }

  // 4. Postagem: 1 oferta por ciclo. Se a escolhida falhar na revalidação
  // (API instável) ou for descartada, tenta a PRÓXIMA da fila no mesmo
  // ciclo (máx. 3 tentativas) — uma oferta travada não para o canal.
  const block = canPostNow(state, cfg, now);
  if (block) {
    log(`[piloto] Sem postagem neste ciclo: ${block}.`);
  } else if (state.queue.length === 0) {
    log('[piloto] Fila vazia — nada para postar.');
  } else {
    const { blockedCategories, avoidCategories } = diversitySets(state, now);
    const held: Offer[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const { next, rest } = dequeueDiverse(state.queue, blockedCategories, avoidCategories);
      if (!next) {
        log('[piloto] Sem postagem neste ciclo: diversidade — categorias na fila já atingiram o limite do dia.');
        break;
      }
      const posted = await tryPostOffer(next, { cfg, client, state, dryRun, sender: opts.sender, log, now, alertSender: opts.alertSender, statePath });
      if (posted === 'posted') {
        state.queue = [...held, ...rest];
        result.posted = 1;
        state.failures = 0;
        state.nextPostAfter = nextPostTime(cfg, now).toISOString();
        break;
      } else if (posted === 'discarded') {
        state.queue = rest;
        result.discarded += 1;
        continue;
      } else if (posted === 'failed') {
        held.push(next);
        state.queue = rest;
        result.failures = state.failures;
        result.paused = state.paused;
        if (state.paused) { state.queue = [...held, ...rest]; held.length = 0; break; }
        continue;
      } else {
        state.queue = [...held, next, ...rest];
        held.length = 0;
        break;
      }
    }
    if (held.length > 0) state.queue = [...held, ...state.queue];
  }

  await refreshChannelMembers(state, cfg, dryRun, now, log);

  // Auditoria 2026-12-23 (§9.3/§9.6): mix de fontes do dia VISÍVEL em
  // todo ciclo — carona 0 ou feed genérico acima de 30% é desvio
  // registrado, nunca descoberta posterior.
  {
    const todayStr = todayInSaoPaulo(now);
    const postsTodayAll = Object.values(state.posted).filter((p) => todayInSaoPaulo(new Date(p.postedAt)) === todayStr);
    const validatedToday = postsTodayAll.filter((p) => p.discoveryLane === 'validated').length;
    const feedToday = postsTodayAll.filter((p) => isGenericFeedOrigin({ category: p.category })).length;
    log(`[piloto] Fontes de hoje: ${postsTodayAll.length} post(s) — carona ${validatedToday}, feed genérico ${feedToday} (${postsTodayAll.length ? Math.round((feedToday / postsTodayAll.length) * 100) : 0}%).`);
    if (validatedToday === 0) log('[piloto] Carona 0 hoje até aqui: nenhum validado postado (inbox/suprimento) — registrado, não silencioso.');
  }

  state.lastRunAt = now.toISOString();
  result.failures = state.failures;
  result.paused = state.paused;
  saveState(state, statePath);
  return result;
}

type PostOutcome = 'posted' | 'discarded' | 'skipped' | 'failed';

async function tryPostOffer(
  offer: Offer,
  ctx: {
    cfg: PilotConfig;
    client: { getOffer(itemId: string, keyword?: string): Promise<Offer | null>; generateShortLink(url: string, keyword?: string, subIds?: string[]): Promise<string> };
    state: ReturnType<typeof loadState>;
    dryRun: boolean;
    sender?: (offer: Offer, opts?: { priceDropFrom?: number }) => Promise<number | void>;
    alertSender?: (adminId: string, text: string) => Promise<void>;
    statePath: string;
    log: (msg: string) => void;
    now: Date;
  },
): Promise<PostOutcome> {
  const { cfg, client, state, log, now } = ctx;
  if (telegramApprovalBlocks(offer)) {
    log(`[piloto] Descartada "${offer.title.slice(0,60)}": motor de oportunidade REPROVOU a distribuição no Telegram — aprovação agora trava (auditoria 2026-12-23).`);
    return 'discarded';
  }
  if (isQueueExpired(offer, now)) {
    log(`[piloto] Descartada "${offer.title.slice(0,60)}": TTL da fila vencido (${Math.floor(queueAgeHours(offer,now))}h > 72h).`);
    return 'discarded';
  }
  if (needsQueueRevalidation(offer, now) && !hasShopeeCredentials(cfg)) {
    log(`[piloto] Descartada "${offer.title.slice(0,60)}": 48–72h na fila sem API para revalidar preço/desconto/estoque.`);
    return 'discarded';
  }

  // Revalidação segundos antes de postar.
  let fresh: Offer | null = null;
  if (hasShopeeCredentials(cfg)) {
    try {
      fresh = await client.getOffer(offer.itemId, offer.keyword);
    } catch (err) {
      // Erro transitório (ex.: [10000] após retries): mantém na fila.
      // Erro NÃO transitório (ex.: "wrong type"): descarta a oferta —
      // senão ela trava no topo da fila e nenhum post sai nunca.
      if (!isTransientShopeeError(err)) {
        log(`[piloto] Descartada "${offer.title.slice(0, 60)}": revalidação falhou de forma definitiva (${err instanceof Error ? err.message : String(err)}).`);
        return 'discarded';
      }
      log(`[piloto] Revalidação falhou para ${offer.itemId}: ${err instanceof Error ? err.message : String(err)} — oferta mantida na fila.`);
      return 'failed';
    }
    if (!fresh) {
      log(`[piloto] Descartada "${offer.title.slice(0, 60)}": item sumiu da API na revalidação.`);
      return 'discarded';
    }
    if (fresh.price > offer.price || (offer.validatedTier !== 'outlier' && offer.validatedTier !== 'provavel' && fresh.discountPct < cfg.minDiscountPct)) {
      log(
        `[piloto] Descartada "${offer.title.slice(0, 60)}": preço subiu R$ ${offer.price.toFixed(2)} -> R$ ${fresh.price.toFixed(2)} ou desconto sumiu (${fresh.discountPct}%).`,
      );
      recordPrice(state, offer.itemId, fresh.price, now.toISOString());
      return 'discarded';
    }
    // Preço caiu desde a coleta: usa o preço fresco, preservando
    // descoberta/camada e recalculando score separado + filtros.
    offer = enrichOffer({ ...fresh, firstSeenAt: offer.firstSeenAt, validated: offer.validated,
      validatedTier: offer.validatedTier, validatedPlays: offer.validatedPlays,
      validatedEntryId: offer.validatedEntryId, validatedProductKey: offer.validatedProductKey,
      validatedComments: offer.validatedComments, validatedCuratedProfile: offer.validatedCuratedProfile,
      referenceProfile: offer.referenceProfile, referencePostUrl: offer.referencePostUrl,
      referencePublishedAt: offer.referencePublishedAt, referenceSnapshotAt: offer.referenceSnapshotAt,
      referencePreviousPlays: offer.referencePreviousPlays, referencePreviousComments: offer.referencePreviousComments,
      referencePreviousSnapshotAt: offer.referencePreviousSnapshotAt,
      validatedAgeHours: offer.validatedAgeHours, validatedPlaysPerHour: offer.validatedPlaysPerHour,
      validatedCommentsPerHour: offer.validatedCommentsPerHour,
      validatedIntervalPlaysPerHour: offer.validatedIntervalPlaysPerHour,
      validatedIntervalCommentsPerHour: offer.validatedIntervalCommentsPerHour,
      validatedImpulseRatio: offer.validatedImpulseRatio, validatedMomentumScore: offer.validatedMomentumScore,
      fidelity: offer.fidelity, discoverySource: offer.discoverySource,
      videoDemonstrated: offer.videoDemonstrated, videoSales: offer.videoSales,
      videoCreators: offer.videoCreators, expansionSourceId: offer.expansionSourceId, expansionPlatform: offer.expansionPlatform, expansionSourceStatus: offer.expansionSourceStatus, expansionNeed: offer.expansionNeed, expansionSignal: offer.expansionSignal, discoveryLane: offer.discoveryLane, radarSourceScore: offer.radarSourceScore, radarSourceRole: offer.radarSourceRole, radarCommentIntentScore: offer.radarCommentIntentScore, radarPurchaseIntentRate: offer.radarPurchaseIntentRate, radarDissemination: offer.radarDissemination, competition: offer.competition, metaAdSignal: offer.metaAdSignal, identification: offer.identification, listingComparison: offer.listingComparison }, state, now);
    const freshReason = filterReason(offer, cfg, priceHistoryFor(state,offer));
    if (telegramApprovalBlocks(offer)) {
      log(`[piloto] Descartada "${offer.title.slice(0,60)}" na revalidação: aprovação de Telegram rejeitada pelo motor de oportunidade.`);
      return 'discarded';
    }
    if (freshReason || offer.score < minScoreFor(offer,cfg)) {
      log(`[piloto] Descartada "${offer.title.slice(0,60)}" na revalidação: ${freshReason ?? `score ${offer.score}`}.`);
      recordPrice(state, offer.itemId, offer.price, now.toISOString());
      return 'discarded';
    }
  } else if (offer.sourceDetail === 'manual' && offer.price <= 0) {
    // Oferta manual sem preço validado: nunca posta.
    log(`[piloto] Oferta manual ${offer.itemId} sem preço validado — mantida na fila até haver credenciais Shopee.`);
    return 'skipped';
  }

  // Short link (só com credenciais; sem elas, usa a URL original).
  if (hasShopeeCredentials(cfg) && offer.affiliateUrl && !offer.shortUrl) {
    try {
      // Cadeia ÚNICA fabio|telegram|produto|cliquepremiado no
      // utmContent/Sub ID (migração 2026-12-31; antes era
      // zappa|canal|mecanismo|fonte). Sem isso, conversão vira
      // agregado sem dono. Montagem única em chain.ts — a mesma
      // usada pelo Instagram (DMs) com o canal de cada superfície;
      // vitrine/pacotes reusam este link do post.
      offer.subIds = subIdsForOffer('telegram', offer);
      offer.shortUrl = await client.generateShortLink(offer.affiliateUrl, offer.keyword, offer.subIds);
    } catch {
      // Falha no encurtador não bloqueia: usa o link longo.
    }
  }

  if (ctx.dryRun) {
    log(
      `[dry-run] POSTARIA: "${offer.title}" | R$ ${offer.price.toFixed(2)} (de R$ ${offer.originalPrice.toFixed(2)}, -${offer.discountPct}%) | score ${offer.score} | ${offer.shortUrl ?? offer.affiliateUrl}`,
    );
    return 'skipped';
  }

  if (!cfg.postingEnabled || !cfg.telegramBotToken) {
    log('[piloto] Postagem real bloqueada: POSTING_ENABLED=false ou sem TELEGRAM_BOT_TOKEN.');
    return 'skipped';
  }
  if (!ctx.sender) {
    log('[piloto] Postagem real bloqueada: nenhum sender (agente de Telegram) injetado neste ciclo.');
    return 'skipped';
  }

  // TRAVA ANTI-DUPLICATA PRÉ-ENVIO (2026-12-14, mixer postado 2x):
  // relê o estado do disco imediatamente antes de enviar e funde os
  // `posted` — se outro ciclo (concorrente) já postou este itemId ou
  // título similar, descarta em vez de duplicar no canal.
  let freshQueue: Offer[] = [];
  try {
    const freshState = loadState(ctx.statePath);
    for (const [id, entry] of Object.entries(freshState.posted)) {
      if (!state.posted[id]) state.posted[id] = entry;
    }
    freshQueue = freshState.queue ?? [];
  } catch { /* estado ilegível: segue com o estado em memória */ }
  {
    const postedTitles = Object.entries(state.posted)
      .filter(([,p]) => typeof p.title === 'string' && p.title !== '')
      .map(([itemId,p]) => ({ itemId, title: p.title as string, postedAt: p.postedAt }));
    const queueOthers = [...new Map([...state.queue, ...freshQueue].map(o=>[o.itemId,o])).values()].filter(o=>o.itemId!==offer.itemId);
    const dup = dedupReason(offer, state, postedTitles, cfg.dedupDays, now, { allowRepostSameItem: isRepostEligible(offer,state,cfg,now), queue: queueOthers });
    if (dup) {
      log(`[piloto] Anti-repetição pré-envio: "${offer.title.slice(0, 60)}" (${dup}).`);
      // Teto/cooldown segura (validado fica primeiro elegível); duplicata descarta.
      return /^(teto|cooldown|fila:)/.test(dup) ? 'skipped' : 'discarded';
    }
  }

  let sentMessageId: number | void;
  try {
    // Repost por queda de preço: o sender usa a mensagem de queda, com o
    // preço anterior real (nunca inventado) — ver templates.ts.
    const postedEntry = state.posted[offer.itemId];
    const priceDropFrom =
      postedEntry && isRepostEligible(offer, state, cfg, now) ? postedEntry.price : undefined;
    sentMessageId = await ctx.sender(offer, priceDropFrom !== undefined ? { priceDropFrom } : undefined);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`[piloto] Falha ao enviar "${offer.title.slice(0, 60)}": ${msg}`);
    if (recordFailure(state, cfg)) {
      await alertAutoPause(cfg, ctx.dryRun, `envio ao Telegram falhando (${msg.slice(0, 160)})`, state.failures, log, ctx.alertSender);
    }
    return 'failed';
  }

  markPosted(state, { ...offer, postedAt: now.toISOString() }, now.toISOString(), typeof sentMessageId === 'number' ? sentMessageId : undefined);
  log(`[piloto] POSTADO: "${offer.title}" | R$ ${offer.price.toFixed(2)} | score ${offer.score}.`);
  return 'posted';
}

/**
 * Ponto de entrada CLI: `node dist/run.js --once [--dry-run]`.
 * PILOT_KEYWORD (env, vindo do input `keyword` do workflow_dispatch)
 * força a keyword deste ciclo — para testar uma keyword específica sem
 * esperar o rodízio. Vazio = rodízio automático.
 */
export function main(argv: string[] = process.argv.slice(2)): Promise<RunCycleResult> {
  const once = argv.includes('--once');
  const dryRun = argv.includes('--dry-run') ? true : undefined;
  const keyword = process.env.PILOT_KEYWORD?.trim() || undefined;
  return runCycle({ once, dryRun, keyword, sender: resolveSender(defaultConfig, dryRun) });
}

/**
 * Decide se o ciclo pode enviar de verdade e, se sim, cria o sender do
 * Telegram. Regra dura (a mesma do motor): POSTING_ENABLED='true' E
 * DRY_RUN='false' E token E chat presentes. Em qualquer outro caso,
 * devolve undefined e o ciclo só loga (dry-run) — o comportamento
 * default não muda: sem autorização explícita, nada é enviado.
 */
export function resolveSender(cfg: PilotConfig, dryRunOverride?: boolean): OfferSender | undefined {
  const effectiveDryRun = dryRunOverride ?? cfg.dryRun;
  const effectiveCfg: PilotConfig = { ...cfg, dryRun: effectiveDryRun };
  if (!canPostReally(effectiveCfg) || cfg.telegramChatId === '') return undefined;
  return createOfferSender(cfg.telegramBotToken, cfg.telegramChatId);
}

const isMain = process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isMain) {
  main()
    .then((r) => {
      console.log(`[piloto] Ciclo concluído: keyword="${r.keyword}" encontradas=${r.found} enfileiradas=${r.queued} postadas=${r.posted} descartadas=${r.discarded} dryRun=${r.dryRun} pausado=${r.paused}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[piloto] Ciclo falhou:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
