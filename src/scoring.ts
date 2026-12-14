/**
 * Scoring de ofertas — função pura, testável, sem I/O.
 * Score 0–100: desconto (até 35) + comissão (até 20) + vendas (até 30)
 * + avaliação (até 15). Limiar mínimo 60 para entrar na fila.
 *
 * Reimplementado do zero a partir do desenho (pesos documentados na
 * auditoria). Nenhum código copiado dos repos auditados.
 *
 * PESOS 2026-12-10 (regra do Fábio: "o piloto está buscando O QUE VENDE?"):
 * vendas valem 30 (antes 20) — velocidade de vendas e compra por impulso
 * pesam mais que desconto puro; desconto 35 (antes 40), comissão 20
 * (antes 25), avaliação 15. O piso de qualidade NÃO muda: desconto real
 * >= 20% e avaliação >= 4,0 continuam obrigatórios nos filtros.
 */
import type { Offer } from './types.js';

export const MIN_SCORE_DEFAULT = 60;

/** Pontos pelo desconto (0–35). Escala linear até 70% de desconto. */
export function discountPoints(discountPct: number): number {
  if (!Number.isFinite(discountPct) || discountPct <= 0) return 0;
  return Math.min(35, (discountPct / 70) * 35);
}

/** Pontos pela comissão estimada em BRL (0–20). Escala logarítmica suave. */
export function commissionPoints(commission: number): number {
  if (!Number.isFinite(commission) || commission <= 0) return 0;
  // R$ 0,50 -> ~3,5 pts; R$ 2 -> ~9,5; R$ 5 -> ~15,6; R$ 10+ -> 20.
  return Math.min(20, Math.log10(commission + 1) * 20);
}

/** Pontos pelas vendas (0–30). Escala logarítmica: 50 vendas ~ 12,8 pts. */
export function soldPoints(sold: number): number {
  if (!Number.isFinite(sold) || sold <= 0) return 0;
  return Math.min(30, (Math.log10(sold + 1) / Math.log10(10001)) * 30);
}

/** Pontos pela avaliação (0–15). Só avaliações >= 4.0 pontuam. */
export function ratingPoints(rating: number): number {
  if (!Number.isFinite(rating) || rating < 4.0) return 0;
  return Math.min(15, ((rating - 4.0) / 1.0) * 15);
}

/** Termos de título que sinalizam achadinho diferenciado/efeito uau. */
export const WOW_TERMS = [
  'mini', 'portátil', 'portatil', 'dobrável', 'dobravel', 'magnético', 'magnetico',
  'led', 'usb', 'recarregável', 'recarregavel', 'automático', 'automatico',
  'inteligente', 'multifuncional', 'organizador', 'massageador', '3 em 1',
  'sem fio', 'adesivo', 'giratório', 'giratorio', 'retrátil', 'retratil',
] as const;

export type ImpulseInput = Pick<Offer, 'discountPct' | 'sold'> &
  Partial<Pick<Offer, 'price' | 'commissionRate' | 'title'>>;

/**
 * Bônus impulso/uau (0–12) — pedido do Fábio 2026-12-14: compra por
 * impulso, achadinho efeito uau, diferenciado, muitas vendas e comissão
 * atrativa. SÓ sinais reais da API: preço (ticket de impulso), desconto,
 * vendas, commissionRate e termos do título. A API NÃO expõe vídeos da
 * Shopee nem nº de divulgadores — isso não é estimado nem inventado
 * (ver docs/criterio-selecao.md). Piso de qualidade inalterado.
 */
export function impulsePoints(offer: ImpulseInput): number {
  let pts = 0;
  const price = offer.price ?? 0;
  if (price > 0 && price <= 30) pts += 4;
  else if (price <= 60 && price > 0) pts += 3;
  else if (price <= 100 && price > 0) pts += 2;
  else if (price <= 150 && price > 0) pts += 1;
  if (offer.discountPct >= 50) pts += 3;
  else if (offer.discountPct >= 40) pts += 2;
  if (offer.sold >= 5000) pts += 3;
  else if (offer.sold >= 1000) pts += 2;
  const rate = offer.commissionRate ?? 0;
  if (rate >= 10) pts += 3;
  else if (rate >= 7) pts += 2;
  else if (rate >= 5) pts += 1;
  const title = (offer.title ?? '').toLowerCase();
  const hits = new Set(WOW_TERMS.filter((t) => title.includes(t)));
  pts += Math.min(3, hits.size);
  return Math.min(12, pts);
}

export interface ScoreBreakdown {
  discount: number;
  commission: number;
  sold: number;
  rating: number;
  impulse: number;
  total: number;
}

export type ScoreInput = Pick<Offer, 'discountPct' | 'commission' | 'sold' | 'rating'> &
  Partial<Pick<Offer, 'price' | 'commissionRate' | 'title'>>;

export function scoreBreakdown(offer: ScoreInput): ScoreBreakdown {
  const discount = discountPoints(offer.discountPct);
  const commission = commissionPoints(offer.commission);
  const sold = soldPoints(offer.sold);
  const rating = ratingPoints(offer.rating);
  const impulse = impulsePoints(offer);
  const total = Math.round(Math.min(100, discount + commission + sold + rating + impulse));
  return { discount, commission, sold, rating, impulse, total };
}

/** Score 0–100 de uma oferta. Função pura. */
export function scoreOffer(offer: ScoreInput): number {
  return scoreBreakdown(offer).total;
}

/** A oferta atinge o limiar mínimo para entrar na fila? */
export function passesScore(offer: ScoreInput, minScore = MIN_SCORE_DEFAULT): boolean {
  return scoreOffer(offer) >= minScore;
}
