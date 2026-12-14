/**
 * Dedup de ofertas — funções puras, testáveis, sem I/O.
 *
 * Regra anti-repetição ENRIJECIDA (Fábio, 2026-12-14 — o mixer elétrico
 * saiu às 14:18 e de novo às 16:24 com outro itemId e título quase igual;
 * a regra antiga, Jaccard >= 0,8, deixou passar porque palavras de
 * marketing diluem o título: Jaccard dos dois mixers era só ~0,58):
 *
 * 1. Mesmo itemId postado nos últimos 7 dias -> bloqueado.
 * 2. Título com similaridade forte de TOKENS CENTRAIS a um título
 *    postado nos últimos 7 dias OU presente na fila -> bloqueado.
 *    Similaridade central = |interseção| / min(|A|, |B|) sobre os
 *    tokens centrais (sem stopwords, sem enchimento de marketing tipo
 *    "portátil/recarregável/premium", com radical leve: plural e
 *    gênero neutralizados). Limiar 0,6 com pelo menos 3 tokens
 *    centrais em comum — bem mais rígido que o Jaccard 0,8 anterior:
 *    os dois mixers têm 7 tokens centrais em comum em 8 = 0,875.
 *
 * Vale na seleção (contra postados + fila + lote do ciclo), na fila
 * (enqueue/pruneDuplicateQueue) e na trava pré-envio do run.ts.
 */
import type { Offer, PilotState } from './types.js';

const STOPWORDS = new Set([
  'de', 'do', 'da', 'dos', 'das', 'em', 'com', 'para', 'por', 'e', 'o', 'a',
  'os', 'as', 'um', 'uma', 'uns', 'umas', 'no', 'na', 'nos', 'nas', 'se',
  'ao', 'aos', 'que', 'kit', 'novo', 'nova', 'original',
]);

/**
 * Enchimento de marketing: não identifica o produto e só dilui a
 * similaridade (foi o que deixou o segundo mixer passar). Fora dos
 * tokens centrais.
 */
const GENERIC_TOKENS = new Set([
  'portatil', 'recarregavel', 'premium', 'qualidade', 'multiuso',
  'pratico', 'pratica', 'transparente', 'variedade', 'mega', 'super',
  'profissional', 'universal', 'ajustavel', 'dobravel', 'automatico',
  'automatica', 'inteligente', 'moderno', 'moderna', 'luxo', 'top',
  'melhor', 'promocao', 'oferta', 'desconto', 'barato', 'grande',
  'pequeno', 'pequena', 'mini', 'cores', 'cor',
]);

/** Normaliza um título em tokens: minúsculas, sem acentos/pontuação. */
export function normalizeTitle(title: string): string[] {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/** Radical leve: neutraliza plural e gênero (bolsas->bols, elétrico/a->eletric). */
function stem(token: string): string {
  let t = token;
  if (t.length > 4 && t.endsWith('s')) t = t.slice(0, -1);
  if (t.length > 5 && (t.endsWith('a') || t.endsWith('o'))) t = t.slice(0, -1);
  return t;
}

/**
 * Tokens centrais do título: os que identificam o produto, sem
 * stopwords, sem enchimento de marketing, sem números puros e com
 * radical leve. Ex.: os dois mixers de 2026-12-14 compartilham
 * batedor/misturador/mixer/eletric/leite/cafe/ovo.
 */
export function coreTitleTokens(title: string): string[] {
  const seen = new Set<string>();
  for (const raw of normalizeTitle(title)) {
    if (/^\d+$/.test(raw)) continue;
    if (GENERIC_TOKENS.has(raw)) continue;
    seen.add(stem(raw));
  }
  return [...seen];
}

/** Similaridade de Jaccard entre dois conjuntos de tokens (0–1). */
export function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const t of setA) if (setB.has(t)) intersection++;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Similaridade forte entre dois títulos (0–1): fração dos tokens
 * centrais do título mais curto que aparece no outro (overlap
 * coefficient). Título curto contido num longo = mesmo produto.
 */
export function titleSimilarity(titleA: string, titleB: string): number {
  const a = coreTitleTokens(titleA);
  const b = coreTitleTokens(titleB);
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let intersection = 0;
  for (const t of a) if (setB.has(t)) intersection++;
  return intersection / Math.min(a.length, b.length);
}

/** Nº de tokens centrais em comum entre dois títulos. */
export function commonCoreTokens(titleA: string, titleB: string): number {
  const setB = new Set(coreTitleTokens(titleB));
  return coreTitleTokens(titleA).filter((t) => setB.has(t)).length;
}

/**
 * Limiar da similaridade central. 0,6 = 60% dos tokens centrais do
 * título mais curto em comum (com >= 3 em comum) já é o mesmo produto.
 * Mais rígido que o Jaccard 0,8 anterior, que o mixer repetido furou.
 */
export const TITLE_SIMILARITY_THRESHOLD = 0.6;
export const MIN_COMMON_CORE_TOKENS = 3;
export const DEFAULT_DEDUP_DAYS = 7;

/** Os dois títulos são o mesmo produto pela regra enrijecida? */
export function isSimilarTitle(
  titleA: string,
  titleB: string,
  threshold = TITLE_SIMILARITY_THRESHOLD,
): boolean {
  return (
    commonCoreTokens(titleA, titleB) >= MIN_COMMON_CORE_TOKENS &&
    titleSimilarity(titleA, titleB) >= threshold
  );
}

/** O itemId já foi postado dentro da janela de dedup? */
export function isDuplicateById(
  itemId: string,
  state: PilotState,
  dedupDays = DEFAULT_DEDUP_DAYS,
  now = new Date(),
): boolean {
  const entry = state.posted[itemId];
  if (!entry) return false;
  const postedAt = new Date(entry.postedAt).getTime();
  if (Number.isNaN(postedAt)) return false;
  const ageMs = now.getTime() - postedAt;
  return ageMs >= 0 && ageMs < dedupDays * 24 * 60 * 60 * 1000;
}

/**
 * O título é similar demais a um título já postado (e ainda dentro da
 * janela de dedup)? `postedTitles` = títulos dos itens em state.posted
 * e/ou da fila (fila entra com postedAt = agora: nunca expira).
 */
export function isDuplicateByTitle(
  title: string,
  postedTitles: { title: string; postedAt: string }[],
  dedupDays = DEFAULT_DEDUP_DAYS,
  threshold = TITLE_SIMILARITY_THRESHOLD,
  now = new Date(),
): boolean {
  const cutoff = now.getTime() - dedupDays * 24 * 60 * 60 * 1000;
  for (const p of postedTitles) {
    const t = new Date(p.postedAt).getTime();
    if (Number.isNaN(t) || t < cutoff) continue;
    if (isSimilarTitle(title, p.title, threshold)) return true;
  }
  return false;
}

/** Motivo do bloqueio, ou null se a oferta pode entrar na fila. */
export function dedupReason(
  offer: Offer,
  state: PilotState,
  postedTitles: { title: string; postedAt: string }[],
  dedupDays = DEFAULT_DEDUP_DAYS,
  now = new Date(),
): string | null {
  if (isDuplicateById(offer.itemId, state, dedupDays, now)) {
    return `itemId ${offer.itemId} já postado nos últimos ${dedupDays} dias`;
  }
  if (isDuplicateByTitle(offer.title, postedTitles, dedupDays, TITLE_SIMILARITY_THRESHOLD, now)) {
    return `título similar (tokens centrais >= ${TITLE_SIMILARITY_THRESHOLD}) a um post dos últimos ${dedupDays} dias ou à fila`;
  }
  return null;
}

/**
 * Limpa a fila viva: remove oferta duplicada contra postados dos
 * últimos `dedupDays` dias e contra outra oferta já mantida na fila
 * (fica a primeira, a fila já vem ordenada por score). `isExempt`
 * protege o repost legítimo por queda de preço.
 */
export function pruneDuplicateQueue(
  queue: Offer[],
  state: PilotState,
  dedupDays = DEFAULT_DEDUP_DAYS,
  now = new Date(),
  isExempt: (offer: Offer) => boolean = () => false,
): { queue: Offer[]; removed: Offer[] } {
  const postedTitles = Object.values(state.posted)
    .filter((p) => typeof p.title === 'string' && p.title !== '')
    .map((p) => ({ title: p.title as string, postedAt: p.postedAt }));
  const kept: Offer[] = [];
  const removed: Offer[] = [];
  const seenIds = new Set<string>();
  for (const offer of queue) {
    if (seenIds.has(offer.itemId)) {
      removed.push(offer);
      continue;
    }
    seenIds.add(offer.itemId);
    if (!isExempt(offer)) {
      const againstPosted = dedupReason(offer, state, postedTitles, dedupDays, now);
      const againstQueue = kept.some((k) => isSimilarTitle(offer.title, k.title));
      if (againstPosted || againstQueue) {
        removed.push(offer);
        continue;
      }
    }
    kept.push(offer);
  }
  return { queue: kept, removed };
}
