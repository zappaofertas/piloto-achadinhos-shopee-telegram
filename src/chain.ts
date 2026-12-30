/**
 * Cadeia de Sub IDs da Zappa: `zappa|canal|mecanismo|fonte`
 * (Radar fase 4, 2026-12-21). Fonte ÚNICA da montagem da cadeia —
 * antes ela vivia inline no fluxo de postagem do Telegram (run.ts) e
 * nenhuma outra superfície gerava links com a cadeia: vitrine, página
 * de pacotes, DMs e stories reaproveitavam o link do post (canal
 * telegram) ou links antigos sem cadeia nenhuma. A auditoria de
 * superfícies de 2026-12-30 (85 cliques reais, 0 com Sub ID) provou o
 * custo disso: sem a cadeia no link clicado, clique/conversão chega
 * aggregate-only e a calibração do Radar fica zerada.
 *
 * Regra: todo link de afiliado gerado pela Zappa nasce com a cadeia e
 * com o canal da superfície onde ele vai ser clicado (telegram,
 * vitrine, whatsapp, instagram…), nunca com o canal de outra.
 */
import { mechanismOf } from './dedup.js';
import type { Offer, PostedRecord } from './types.js';

/**
 * Normaliza um trecho da cadeia: minúsculas, sem @ inicial, sem
 * acentos, SÓ [a-z0-9] concatenado, máx. 40.
 *
 * Hífen é PROIBIDO: a API da Shopee rejeita subId com hífen (erro
 * 11001 "invalid sub id", provado ao vivo em 2026-12-30 no run
 * 52815544628 — 45 dos 60 itens mais novos falharam só por isso).
 * O formato histórico com hífen (2026-12-21) fazia o generateShortLink
 * falhar em silêncio e o post sair com o offerLink puro, sem cadeia —
 * é a causa raiz dos 85 cliques 100% aggregate-only da fase 6.
 */
export function slugChainPart(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^@/, '')
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 40);
}

/** Monta a cadeia completa a partir das partes brutas. */
export function buildSubIdChain(canal: string, mechanism: string, sourceRaw: string): string[] {
  return ['zappa', slugChainPart(canal), slugChainPart(mechanism), slugChainPart(sourceRaw)].filter(
    Boolean,
  );
}

/** Fonte da cadeia a partir de uma Offer (mesma precedência histórica do run.ts). */
export function chainSourceOfOffer(offer: Offer): string {
  return offer.referenceProfile ?? offer.discoverySource ?? offer.discoveryLane ?? 'core';
}

/** Cadeia do post de Telegram (ou de outra superfície) para uma Offer. */
export function subIdsForOffer(canal: string, offer: Offer): string[] {
  return buildSubIdChain(canal, mechanismOf(offer), chainSourceOfOffer(offer));
}

/**
 * Partes da cadeia a partir do snapshot de `posted` (páginas geradas do
 * estado). Quando o post já tem a cadeia registrada, mecanismo/fonte
 * vêm dela (é a verdade do que foi postado); senão, dos campos do
 * snapshot, com a mesma precedência da Offer.
 */
export function chainPartsOfPosted(record: PostedRecord): { mechanism: string; source: string } {
  const fromChain = record.subIds?.length ? record.subIds : undefined;
  return {
    mechanism: fromChain?.[2] ?? record.mechanism ?? 'oferta',
    source:
      fromChain?.[3] ??
      record.referenceProfile ??
      record.discoverySource ??
      record.discoveryLane ??
      'core',
  };
}

/** Cadeia completa para um snapshot de `posted` numa dada superfície. */
export function subIdsForPosted(canal: string, record: PostedRecord): string[] {
  const { mechanism, source } = chainPartsOfPosted(record);
  return buildSubIdChain(canal, mechanism, source);
}
