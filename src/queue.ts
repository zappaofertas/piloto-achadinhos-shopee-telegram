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
import type { Offer } from './types.js';

/** Máximo de ofertas da mesma categoria na fila viva. */
export const MAX_PER_CATEGORY = 2;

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
    if (queueCapReason(offer, kept)) continue; // 2/mecanismo, 8/ampla
    kept.push(offer);
  }
  return kept;
}

/** Ordem da fila: validado primeiro (mais recente), depois score. */
export function compareQueue(a: Offer, b: Offer): number {
  if (!!a.validated !== !!b.validated) return a.validated ? -1 : 1;
  if (a.validated && b.validated) {
    return (b.firstSeenAt ?? '').localeCompare(a.firstSeenAt ?? '');
  }
  return b.score - a.score || b.discountPct - a.discountPct;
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
  const preferred = allowed.find((o) => o.validated || !avoid.has(mechanismOf(o))) ?? allowed[0];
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
