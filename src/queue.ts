/**
 * Fila de ofertas — ordenada por score (maior primeiro), sem duplicatas
 * de itemId. Funções puras sobre arrays (o estado persistente vive em
 * src/state.ts).
 *
 * REGRA DE DIVERSIDADE (Fábio, 2026-12-10 — vale para sempre): o canal
 * nunca pode repetir produtos nem focar num só tipo. Por isso:
 * - no máximo MAX_PER_CATEGORY ofertas da mesma categoria na fila viva;
 * - no máximo MAX_PER_CATEGORY_PER_DAY posts da mesma categoria por dia
 *   (o ciclo usa dequeueDiverse com as categorias bloqueadas do dia);
 * - o dequeue evita repetir a categoria do post imediatamente anterior
 *   quando há alternativa na fila.
 * Categoria = offer.category (na prática, a keyword que originou a
 * oferta) ou offer.keyword; vazio vira 'outros'.
 *
 * REGRA (Fábio, 2026-12-17/21): validado FURA A FILA/intervalo/avoid,
 * nunca anti-repetição, teto ou cooldown de mecanismo/categoria.
 */
import { broadCategoryOf, isSimilarTitle, mechanismOf, queueCapReason } from './dedup.js';
import type { DiscoveryLane, Offer } from './types.js';
import { opportunityClassRank } from './opportunity.js';

/** Máximo de ofertas do mesmo mecanismo na fila curta. */
export const MAX_PER_CATEGORY = 1;
export const QUEUE_REVALIDATE_AFTER_HOURS = 48;
export const QUEUE_TTL_HOURS = 72;
export const DISCOVERY_QUOTAS: Record<DiscoveryLane, number> = { core: 0.7, validated: 0.2, occasion: 0.1 };

/** Máximo de posts da mesma categoria por dia. */
export const MAX_PER_CATEGORY_PER_DAY = 1; // mecanismo/dia (2026-12-21)

/** Categoria de uma oferta para a regra de diversidade. */
export function categoryOf(offer: Pick<Offer, 'category' | 'keyword'> & { title?: string }): string {
  return mechanismOf(offer);
}
export { broadCategoryOf, mechanismOf };

/** Conta quantas ofertas há por categoria numa lista. */
export function countByCategory(offers: Pick<Offer, 'category' | 'keyword'>[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const o of offers) {
    const c = categoryOf(o);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return counts;
}

/**
 * Insere ofertas na fila, ordenando por score decrescente, sem duplicar
 * itemId NEM título similar (tokens centrais — regra enrijecida
 * 2026-12-14: dois itens diferentes do mesmo produto não coexistem na
 * fila; fica o de maior score).
 */
export function enqueue(queue: Offer[], offers: Offer[]): Offer[] {
  const seen = new Set(queue.map((o) => o.itemId));
  const merged = [...queue];
  for (const offer of offers) {
    if (seen.has(offer.itemId)) continue;
    seen.add(offer.itemId);
    merged.push(offer);
  }
  merged.sort(compareQueue);
  const kept: Offer[] = [];
  for (const offer of merged) {
    if (kept.some((k) => isSimilarTitle(offer.title, k.title))) continue;
    if (queueCapReason(offer, kept)) continue; // 1/mecanismo, 8/ampla
    kept.push(offer);
  }
  return kept;
}

/** Ordem da fila: validado primeiro (mais recente), depois score. */
export function validatedRank(o: Offer): number {
  return o.validatedTier === 'outlier' ? 3 : o.validatedTier === 'recent' || o.validatedTier === 'provavel' ? 2 : o.validated ? 1 : 0;
}
export function compareQueue(a: Offer, b: Offer): number {
  const rank = validatedRank(b) - validatedRank(a);
  if (rank) return rank;
  if (validatedRank(a) > 0) return (b.validatedMomentumScore ?? 0) - (a.validatedMomentumScore ?? 0) ||
    (b.opportunity?.total ?? 0) - (a.opportunity?.total ?? 0) ||
    (b.firstSeenAt ?? '').localeCompare(a.firstSeenAt ?? '');
  // Radar fase 3: classe de oportunidade ordena antes do score bruto;
  // D não prioriza e E nem deveria estar na fila (filtro do ciclo).
  // Auditoria 2026-12-23: frescor é SÓ desempate final de ordenação —
  // não entra no score de ninguém.
  return opportunityClassRank(b.opportunity?.classification) - opportunityClassRank(a.opportunity?.classification) ||
    (b.opportunity?.total ?? 0) - (a.opportunity?.total ?? 0) ||
    b.score - a.score || b.discountPct - a.discountPct ||
    (b.scoreComponents?.freshnessRisk ?? 0) - (a.scoreComponents?.freshnessRisk ?? 0);
}
/** Idade da descoberta na fila, em horas. */
export function queueAgeHours(offer: Offer, now = new Date()): number {
  const at = Date.parse(offer.firstSeenAt ?? offer.lastCheckedAt ?? '');
  return Number.isFinite(at) ? Math.max(0, (now.getTime() - at) / 3600000) : 0;
}
export function isQueueExpired(offer: Offer, now = new Date()): boolean {
  return offer.sourceDetail !== 'manual' && queueAgeHours(offer, now) > QUEUE_TTL_HOURS;
}
export function needsQueueRevalidation(offer: Offer, now = new Date()): boolean {
  return offer.sourceDetail !== 'manual' && queueAgeHours(offer, now) > QUEUE_REVALIDATE_AFTER_HOURS;
}
const OCCASION_TERMS = ['presente','personalizado','engracado','engracada','humor','religioso','religiosa','dia das maes','dia dos pais','namorados','natal','aniversario','professora','sem tela','fe '];
export function discoveryLaneOf(offer: Offer): DiscoveryLane {
  if (offer.discoveryLane) return offer.discoveryLane;
  if (offer.validated && offer.validatedTier !== 'adjacent') return 'validated';
  // Lane nasce da FONTE da descoberta (keyword/categoria da busca),
  // NUNCA do título do produto (auditoria 2026-12-30): "Natal" no
  // título transformava qualquer produto em lane 'occasion', ganhando
  // a cota de ocasião e escapando do portão de classe da lane comum —
  // foi assim que uma árvore de Natal classe C postou em 29/12.
  const text = `${offer.keyword ?? ''} ${offer.category ?? ''}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  return OCCASION_TERMS.some((t) => text.includes(t)) ? 'occasion' : 'core';
}
/**
 * Cota de descoberta 70/20/10 numa janela rolante (postados recentes +
 * fila). Core preenche o restante; validado/ocasião não dominam a fila.
 * Tolerância de 1 slot evita travar janela pequena.
 */
export function discoveryQuotaReason(offer: Offer, window: { discoveryLane?: DiscoveryLane }[]): string | null {
  const lane = discoveryLaneOf(offer);
  if (lane === 'core') return null;
  const total = window.length + 1;
  const count = window.filter((o) => (o.discoveryLane ?? 'core') === lane).length + 1;
  const max = Math.max(1, Math.ceil(total * DISCOVERY_QUOTAS[lane]));
  return count > max ? `cota de descoberta ${lane}: ${count}/${total} acima de ${Math.round(DISCOVERY_QUOTAS[lane]*100)}%` : null;
}

/** Remove da fila e devolve o próximo (validado fura a fila). */
export function dequeue(queue: Offer[]): { next: Offer | null; rest: Offer[] } {
  if (queue.length === 0) return { next: null, rest: [] };
  const sorted = [...queue].sort(compareQueue);
  return { next: sorted[0], rest: sorted.slice(1) };
}

/**
 * Remove da fila e devolve o próximo respeitando a diversidade:
 * - nunca devolve oferta de categoria em `blockedCategories` (ex.: já
 *   com 2 posts hoje) — nesse caso next=null e a fila volta intacta;
 * - evita a categoria de `avoidCategories` (ex.: a do post anterior)
 *   quando há alternativa com score menor na fila.
 * Se a fila só tem ofertas bloqueadas, não posta nada neste ciclo (a
 * fila se renova com outras keywords nos ciclos seguintes).
 */
export function dequeueDiverse(
  queue: Offer[],
  blockedCategories: Set<string> = new Set(),
  avoidCategories: Set<string> = new Set(),
): { next: Offer | null; rest: Offer[] } {
  if (queue.length === 0) return { next: null, rest: [] };
  const norm = (set:Set<string>)=>new Set([...set].map(c=>c.startsWith('ampla:')?c:mechanismOf({category:c})));
  const blocked = norm(blockedCategories); const avoid = norm(avoidCategories);
  const sorted = [...queue].sort(compareQueue);
  // Validado fura fila/avoid, NUNCA teto/cooldown/anti-repetição:
  // bloqueado fica segurado e outra categoria elegível pode sair.
  const allowed = sorted.filter((o) => !blocked.has(mechanismOf(o)) && !blocked.has(`ampla:${broadCategoryOf(o)}`));
  if (allowed.length === 0) return { next: null, rest: queue };
  const preferred = allowed.find((o) => validatedRank(o) >= 2 || !avoid.has(mechanismOf(o))) ?? allowed[0];
  return { next: preferred, rest: sorted.filter((o) => o !== preferred) };
}

/** Remove um item da fila por itemId. */
export function removeFromQueue(queue: Offer[], itemId: string): Offer[] {
  return queue.filter((o) => o.itemId !== itemId);
}

/** Tamanho da fila. */
export function queueSize(queue: Offer[]): number {
  return queue.length;
}
