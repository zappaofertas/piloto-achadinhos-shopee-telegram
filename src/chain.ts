/**
 * Cadeia ÚNICA de Sub IDs da operação: `fabio|canal|produto|cliquepremiado`
 * (decisão do Fábio, 2026-12-31 — migração da marcação para o sistema
 * clone Clique Premiado). Fonte ÚNICA da montagem da cadeia.
 *
 * Histórico: até 2026-12-30 a cadeia era `zappa|canal|mecanismo|fonte`
 * (Radar fase 4, 2026-12-21), montada aqui desde a auditoria de
 * superfícies de 2026-12-30. Em 2026-12-31 o Fábio julgou e aprovou
 * unificar a marcação no sistema clone: Telegram e Reels/Instagram são
 * as superfícies de maior volume de cliques e ficavam fora do esquema
 * de marcação de 7 dias do Clique Premiado; e duas leituras famintas
 * (Radar da Zappa × Espiã do clone) aprendiam devagar dos dois lados.
 * Com a cadeia única, todo clique marcado alimenta UMA leitura só —
 * a Espiã/Radar leem direta, indireta e sem atribuição de tudo que a
 * operação posta (a leitura reconhece as DUAS cadeias: ver results.ts).
 *
 * O que muda na forma:
 * - `fabio` é a conta dona da cadeia (a mesma do sistema clone);
 * - `canal` é a superfície onde o link vai ser clicado (telegram,
 *   instagram…), nunca o canal de outra superfície;
 * - `produto` é o slug do produto/mecanismo ([a-z0-9], sem hífen) —
 *   para produtos do robô, o mecanismo normalizado; para produtos do
 *   sistema clone, o slug do próprio produto (ex.: clareadordevirilha);
 * - `cliquepremiado` é o marcador fixo do sistema.
 *
 * O que SAI da cadeia: a FONTE (perfil que validou o produto). Ela
 * continua registrada onde sempre esteve — `state.posted`
 * (referenceProfile/discoverySource/discoveryLane de cada item),
 * `data/validated-inbox.json` e o log de referências — e a leitura de
 * resultados resolve produto→fonte por esse registro (results.ts:
 * sourceByProductSlug), sem inventar fonte quando o registro é
 * ambíguo ou ausente. Mapeamento documentado em
 * docs/criterio-selecao.md (seção da migração 2026-12-31).
 *
 * Regra: todo link de afiliado gerado pela operação nasce com a
 * cadeia e com o canal da superfície onde ele vai ser clicado.
 */
import { mechanismOf } from './dedup.js';
import type { Offer, PostedRecord } from './types.js';

/** Cabeça da cadeia única (conta do sistema clone). */
export const CHAIN_HEAD = 'fabio';
/** Marcador fixo do sistema Clique Premiado (último elemento). */
export const CHAIN_TAIL = 'cliquepremiado';
/** Cabeça da cadeia legada (posts até 2026-12-31; leitura mantém). */
export const LEGACY_CHAIN_HEAD = 'zappa';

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

/** Monta a cadeia única a partir do canal e do slug bruto do produto. */
export function buildSubIdChain(canal: string, productRaw: string): string[] {
  return [
    CHAIN_HEAD,
    slugChainPart(canal),
    slugChainPart(productRaw) || 'oferta',
    CHAIN_TAIL,
  ].filter(Boolean);
}

/** Fonte da cadeia legada a partir de uma Offer (precedência histórica do run.ts). */
export function chainSourceOfOffer(offer: Offer): string {
  return offer.referenceProfile ?? offer.discoverySource ?? offer.discoveryLane ?? 'core';
}

/**
 * Slug do produto para a cadeia a partir de uma Offer: o mecanismo
 * normalizado do produto (mesma chave de dedup/Radar da operação).
 */
export function productSlugOfOffer(offer: Offer): string {
  return mechanismOf(offer);
}

/** Cadeia única para uma Offer numa dada superfície (ex.: telegram). */
export function subIdsForOffer(canal: string, offer: Offer): string[] {
  return buildSubIdChain(canal, productSlugOfOffer(offer));
}

/** Fonte registrada no snapshot de `posted` (mapeamento produto→fonte). */
export function sourceOfPostedRecord(record: PostedRecord): string | undefined {
  return record.referenceProfile ?? record.discoverySource ?? record.discoveryLane;
}

export interface PostedChainParts {
  /** Slug do produto ([a-z0-9]) — elemento `produto` da cadeia única. */
  product: string;
  /** Mecanismo normalizado equivalente (mesma string do slug, sem hífen). */
  mechanism: string;
  /** Fonte registrada no snapshot/cadeia legada (produto→fonte). */
  source: string;
}

/**
 * Partes da cadeia a partir do snapshot de `posted`. Quando o post já
 * tem cadeia registrada, o produto vem DELA (é a verdade do que foi
 * postado) — vale para a cadeia única (fabio|…) e para a legada
 * (zappa|canal|mecanismo|fonte, onde o 3º elemento era o mecanismo).
 * Sem cadeia, o produto é o mecanismo do snapshot. A fonte vem da
 * cadeia legada quando ela existe; senão, dos campos do snapshot
 * (referenceProfile/discoverySource/discoveryLane), com 'core' de
 * último recurso — é o mapeamento produto→fonte que substitui o
 * elemento que saiu da cadeia.
 */
export function chainPartsOfPosted(record: PostedRecord): PostedChainParts {
  const fromChain = record.subIds?.length ? record.subIds : undefined;
  const product =
    fromChain?.[2] ?? (record.mechanism ? slugChainPart(record.mechanism) : 'oferta');
  return {
    product,
    mechanism: product,
    source: fromChain?.[3] ?? sourceOfPostedRecord(record) ?? 'core',
  };
}

/** Cadeia única para um snapshot de `posted` numa dada superfície. */
export function subIdsForPosted(canal: string, record: PostedRecord): string[] {
  const { product } = chainPartsOfPosted(record);
  return buildSubIdChain(canal, product);
}
