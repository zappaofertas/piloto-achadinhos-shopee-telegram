/**
 * Estado persistente do piloto (data/state.json).
 * Escrita atômica: grava em arquivo temporário e renomeia por cima.
 * Histórico de preços com retenção de 90 dias (configurável).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { broadCategoryOf, mechanismOf } from './dedup.js';
import type { MechanismResult, Offer, PilotState } from './types.js';

export const DEFAULT_STATE_PATH = resolve('data/state.json');

export function emptyState(): PilotState {
  return {
    posted: {},
    queue: [],
    failures: 0,
    paused: false,
    postsToday: { date: '', count: 0 },
    lastRunAt: null,
    priceHistory: {},
    nextPostAfter: null,
    mechanismResults: {}, radarObservations: {}, conversionResults: {}, clickResults: {}, resultImports: {}, resultAggregates: { mechanism:{}, category:{}, source:{}, channel:{}, product:{}, listing:{} }, expansionSourcePerformance: {},
    removedPosted: {},
  };
}

/** Carrega o estado; se o arquivo não existir ou estiver corrompido, devolve estado vazio.
 *  Compatibilidade retroativa: estados antigos sem `title` nos posts e sem
 *  `nextPostAfter` carregam normalmente (title ausente, nextPostAfter null). */
export function loadState(statePath: string = DEFAULT_STATE_PATH): PilotState {
  try {
    const raw = readFileSync(statePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PilotState>;
    const base = emptyState();
    const loaded: PilotState = {
      posted: parsed.posted ?? base.posted,
      queue: Array.isArray(parsed.queue) ? parsed.queue : base.queue,
      failures: typeof parsed.failures === 'number' ? parsed.failures : 0,
      paused: parsed.paused === true,
      postsToday: parsed.postsToday ?? base.postsToday,
      lastRunAt: parsed.lastRunAt ?? null,
      priceHistory: parsed.priceHistory ?? base.priceHistory,
      nextPostAfter: typeof parsed.nextPostAfter === 'string' ? parsed.nextPostAfter : null,
      mechanismResults: parsed.mechanismResults && typeof parsed.mechanismResults === 'object' ? parsed.mechanismResults : {},
      radarObservations: parsed.radarObservations && typeof parsed.radarObservations === 'object' ? parsed.radarObservations : {},
      conversionResults: parsed.conversionResults && typeof parsed.conversionResults === 'object' ? parsed.conversionResults : {},
      clickResults: parsed.clickResults && typeof parsed.clickResults === 'object' ? parsed.clickResults : {},
      resultImports: parsed.resultImports && typeof parsed.resultImports === 'object' ? parsed.resultImports : {},
      resultAggregates: parsed.resultAggregates && typeof parsed.resultAggregates === 'object' ? parsed.resultAggregates : base.resultAggregates,
      expansionSourcePerformance: parsed.expansionSourcePerformance && typeof parsed.expansionSourcePerformance === 'object' ? parsed.expansionSourcePerformance : {},
      removedPosted: parsed.removedPosted && typeof parsed.removedPosted === 'object' ? parsed.removedPosted : {},
      ...(typeof parsed.lastResultImportAt === 'string' ? { lastResultImportAt: parsed.lastResultImportAt } : {}),
      ...(parsed.channelMembers &&
      typeof parsed.channelMembers.count === 'number' &&
      typeof parsed.channelMembers.checkedAt === 'string'
        ? { channelMembers: parsed.channelMembers }
        : {}),
      ...(Array.isArray(parsed.channelMembersHistory)
        ? {
            channelMembersHistory: parsed.channelMembersHistory.filter(
              (h) =>
                h &&
                typeof h.count === 'number' &&
                typeof h.checkedAt === 'string' &&
                typeof h.delta === 'number',
            ),
          }
        : {}),
    };
    // Lápides (removedPosted): postado removido NÃO volta — nem por um
    // estado velho gravado por cima, nem pelo merge de união entre
    // ciclos. Só cai a lápide se houver post NOVO do mesmo item
    // (postedAt posterior à remoção), que é o caso legítimo.
    for (const [itemId, tomb] of Object.entries(loaded.removedPosted ?? {})) {
      const rec = loaded.posted[itemId];
      if (rec && String(tomb?.removedAt ?? '') >= String(rec.postedAt ?? '')) {
        delete loaded.posted[itemId];
      }
    }
    backfillMechanismPosts(loaded);
    return loaded;
  } catch {
    return emptyState();
  }
}

/** Salva o estado de forma atômica (tmp + rename). */
export function saveState(state: PilotState, statePath: string = DEFAULT_STATE_PATH): void {
  mkdirSync(dirname(statePath), { recursive: true });
  const tmpPath = `${statePath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
  renameSync(tmpPath, statePath);
}

/** Data de hoje em America/Sao_Paulo (YYYY-MM-DD). */
export function todayInSaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Zera o contador diário se o dia virou. */
export function resetDailyCounterIfNeeded(state: PilotState, now = new Date()): void {
  const today = todayInSaoPaulo(now);
  if (state.postsToday.date !== today) {
    state.postsToday = { date: today, count: 0 };
  }
}

/**
 * Registra um preço no histórico e poda entradas mais antigas que
 * `retentionDays` (default 90).
 */
export function recordPrice(
  state: PilotState,
  itemId: string,
  price: number,
  at = new Date().toISOString(),
  retentionDays = 90,
): void {
  const history = state.priceHistory[itemId] ?? [];
  history.push({ price, at });
  const cutoff = new Date(at).getTime() - retentionDays * 24 * 60 * 60 * 1000;
  state.priceHistory[itemId] = history.filter((h) => new Date(h.at).getTime() >= cutoff);
}

/** Marca uma oferta como postada (posted + histórico + contador do dia).
 *  Guarda também o título, para o dedup por título valer contra posts
 *  antigos (antes só valia contra a fila viva), e a categoria, para a
 *  regra de diversidade (máx. 2 posts da mesma categoria por dia). */
export function markPosted(state: PilotState, offer: Offer, at = new Date().toISOString(), telegramMessageId?: number): void {
  // Post novo do item supera a lápide de uma remoção anterior.
  if (state.removedPosted) delete state.removedPosted[offer.itemId];
  state.posted[offer.itemId] = {
    postedAt: at,
    ...(telegramMessageId ? { telegramMessageId } : {}),
    price: offer.price,
    title: offer.title,
    category: offer.category ?? offer.keyword ?? '',
    mechanism: mechanismOf(offer),
    broadCategory: broadCategoryOf(offer),
    ...(offer.shopName ? { shopName: offer.shopName } : {}),
    ...(offer.shopId ? { shopId: offer.shopId } : {}),
    channel: 'telegram',
    ...(offer.subIds?.length ? { subIds: offer.subIds } : {}),
    ...(offer.shortUrl ? { shortUrl: offer.shortUrl } : {}),
    // Snapshot para a página de pacotes do WhatsApp (ofertas postadas).
    imageUrl: offer.imageUrl,
    affiliateUrl: offer.affiliateUrl,
    originalPrice: offer.originalPrice,
    discountPct: offer.discountPct,
    rating: offer.rating,
    sold: offer.sold,
    ...(offer.discoveryLane ? { discoveryLane: offer.discoveryLane } : {}),
    ...(offer.validatedTier ? { validatedTier: offer.validatedTier } : {}),
    ...(offer.referenceProfile ? { referenceProfile: offer.referenceProfile } : {}),
    ...(offer.referencePostUrl ? { referencePostUrl: offer.referencePostUrl } : {}),
    ...(offer.referencePublishedAt ? { referencePublishedAt: offer.referencePublishedAt } : {}),
    ...(offer.referenceSnapshotAt ? { referenceSnapshotAt: offer.referenceSnapshotAt } : {}),
    ...(offer.validatedAgeHours !== undefined ? { validatedAgeHours: offer.validatedAgeHours } : {}),
    ...(offer.validatedPlaysPerHour !== undefined ? { validatedPlaysPerHour: offer.validatedPlaysPerHour } : {}),
    ...(offer.validatedCommentsPerHour !== undefined ? { validatedCommentsPerHour: offer.validatedCommentsPerHour } : {}),
    ...(offer.validatedImpulseRatio !== undefined ? { validatedImpulseRatio: offer.validatedImpulseRatio } : {}),
    ...(offer.validatedMomentumScore !== undefined ? { validatedMomentumScore: offer.validatedMomentumScore } : {}),
    ...(offer.radarSourceScore !== undefined ? { radarSourceScore: offer.radarSourceScore } : {}),
    ...(offer.radarSourceRole ? { radarSourceRole: offer.radarSourceRole } : {}),
    ...(offer.radarCommentIntentScore !== undefined ? { radarCommentIntentScore: offer.radarCommentIntentScore } : {}),
    ...(offer.radarPurchaseIntentRate !== undefined ? { radarPurchaseIntentRate: offer.radarPurchaseIntentRate } : {}),
    ...(offer.radarDissemination ? { radarDissemination: offer.radarDissemination } : {}),
    ...(offer.competition ? { competition: offer.competition } : {}),
    ...(offer.metaAdSignal ? { metaAdSignal: offer.metaAdSignal } : {}),
    ...(offer.identification ? { identification: offer.identification } : {}),
    ...(offer.listingComparison ? { listingComparison: offer.listingComparison } : {}),
    ...(offer.opportunity ? { opportunity: offer.opportunity } : {}),
    ...(offer.discoverySource ? { discoverySource: offer.discoverySource } : {}),
    ...(offer.expansionSourceId ? { expansionSourceId: offer.expansionSourceId } : {}),
    ...(offer.expansionPlatform ? { expansionPlatform: offer.expansionPlatform } : {}),
    ...(offer.expansionSourceStatus ? { expansionSourceStatus: offer.expansionSourceStatus } : {}),
    ...(offer.expansionNeed ? { expansionNeed: offer.expansionNeed } : {}),
    ...(offer.expansionSignal ? { expansionSignal: offer.expansionSignal } : {}),
    ...(offer.scoreComponents ? { scoreComponents: offer.scoreComponents } : {}),
  };
  const mech = mechanismOf(offer);
  const results = state.mechanismResults ?? (state.mechanismResults = {});
  const current = results[mech] ?? { posts: 0, clicks: 0, entries: 0, sales: 0, commission: 0 };
  results[mech] = { ...current, posts: current.posts + 1, lastPostedAt: at, updatedAt: at };
  recordPrice(state, offer.itemId, offer.price, at);
  resetDailyCounterIfNeeded(state, new Date(at));
  state.postsToday.count += 1;
  state.queue = state.queue.filter((q) => q.itemId !== offer.itemId);
}

/**
 * Registra a contagem de inscritos do canal (medição por ENTRADA real,
 * 2026-12-14): guarda antes/depois e o delta. O histórico só ganha uma
 * entrada quando a contagem MUDA (ou na primeira leitura) — leitura
 * repetida com o mesmo número não infla o histórico, só atualiza o
 * checkedAt. Cap de 500 mudanças. Devolve { before, after, delta }.
 */
export function recordChannelMembers(
  state: PilotState,
  count: number,
  at = new Date().toISOString(),
): { before: number | null; after: number; delta: number } {
  const before = state.channelMembers?.count ?? null;
  const delta = before === null ? 0 : count - before;
  state.channelMembers = { count, checkedAt: at };
  if (before === null || delta !== 0 || !state.channelMembersHistory?.length) {
    // Sem histórico ainda (estado antigo): a leitura atual vira a linha
    // de base antes/depois, mesmo sem mudança neste ciclo.
    const history = state.channelMembersHistory ?? [];
    history.push({ count, checkedAt: at, delta });
    state.channelMembersHistory = history.slice(-500);
  }
  return { before, after: count, delta };
}

/** Último preço conhecido de um item (do histórico ou do registro de post). */
export function lastKnownPrice(state: PilotState, itemId: string): number | null {
  const history = state.priceHistory[itemId];
  if (history && history.length > 0) return history[history.length - 1].price;
  const posted = state.posted[itemId];
  return posted ? posted.price : null;
}

/** Registra resultado próprio (cliques/entradas/vendas/comissão) por
 * mecanismo. Fonte externa futura alimenta aqui; nada é estimado. */
export function recordMechanismResult(
  state: PilotState,
  mechanism: string,
  metrics: Partial<Pick<MechanismResult, 'clicks' | 'entries' | 'sales' | 'commission'>>,
  at = new Date().toISOString(),
): MechanismResult {
  const results = state.mechanismResults ?? (state.mechanismResults = {});
  const current = results[mechanism] ?? { posts: 0, clicks: 0, entries: 0, sales: 0, commission: 0 };
  const add = (v: number | undefined) => Number.isFinite(v) && (v as number) > 0 ? v as number : 0;
  results[mechanism] = {
    ...current,
    clicks: current.clicks + add(metrics.clicks),
    entries: current.entries + add(metrics.entries),
    sales: current.sales + add(metrics.sales),
    commission: current.commission + add(metrics.commission),
    updatedAt: at,
  };
  return results[mechanism];
}


/** Backfill honesto: conta posts históricos por mecanismo; cliques,
 * entradas, vendas e comissão continuam zero até fonte real registrar. */
export function backfillMechanismPosts(state: PilotState): void {
  const results = state.mechanismResults ?? (state.mechanismResults = {});
  const counts = new Map<string, { posts: number; lastPostedAt: string }>();
  for (const posted of Object.values(state.posted)) {
    const mech = posted.mechanism ?? mechanismOf({ title: posted.title ?? '', category: posted.category ?? '', keyword: posted.category ?? '' });
    const current = counts.get(mech) ?? { posts: 0, lastPostedAt: '' };
    current.posts += 1;
    if (posted.postedAt > current.lastPostedAt) current.lastPostedAt = posted.postedAt;
    counts.set(mech, current);
  }
  for (const [mech, count] of counts) {
    const current = results[mech] ?? { posts: 0, clicks: 0, entries: 0, sales: 0, commission: 0 };
    if (current.posts < count.posts) {
      results[mech] = { ...current, posts: count.posts, lastPostedAt: count.lastPostedAt, updatedAt: current.updatedAt ?? count.lastPostedAt };
    }
  }
}
