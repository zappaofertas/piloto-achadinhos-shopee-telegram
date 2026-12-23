/**
 * ShôRadar — concorrência/saturação por produto/mecanismo + tempo no
 * ar de anúncio Meta (Fábio, 2026-12-23; agregado aos critérios
 * originais e às fases 1–5 do Radar, sem apagar nem substituir
 * portões: pisos, diferencial, fidelidade, anti-repetição, tetos e
 * TTL continuam decidindo elegibilidade).
 *
 * Nome vem da ferramenta comercial ShoRadar (registrada na coleta da
 * fase 5, 2026-12-21): o mecanismo dela é medir OFERTA de divulgação
 * por produto — quantas afiliadas/vídeos já empurram o mesmo item —
 * para achar tração com pouca concorrência. Aqui o mecanismo vira
 * dimensão própria da seleção Zappa, com dado rotulado:
 *
 * 1) CONCORRÊNCIA/SATURAÇÃO por produto/mecanismo:
 *    - Shopee Vídeos: nº de vídeos e views (total/maior) quando
 *      visíveis na coleta; nº de divulgadores/criadores quando
 *      verificável (campo videoCreators / ShoRadar = terceiro
 *      comercial, nunca prova de demanda).
 *    - Referências monitoradas: nº de vídeos/posts do mesmo
 *      produto/mecanismo e plays somados.
 *    Cada fonte é registrada como MEDIDA ou NÃO MEDIDA. Não medido =
 *    neutro (sem bônus, sem penalidade) e entra em missingEvidence;
 *    número ausente nunca é estimado nem tratado como zero de mercado.
 *    Saturado PERDE classe; tração forte com pouca oferta SOBE.
 *
 * 2) TEMPO NO AR DE ANÚNCIO META das referências/produto:
 *    anúncio pago rodando há muito tempo é sinal quantificado de
 *    validação (alguém paga há semanas = está vendendo). Medido na
 *    Biblioteca de Anúncios (dias no ar do anúncio mais longevo,
 *    nº de anúncios ativos e nº de anunciantes do mesmo
 *    produto/mecanismo). Agrega pontos de demanda/prova e evidência
 *    de confiança ao motor de oportunidade; NÃO substitui nenhum
 *    portão — não isenta piso, diferencial, fidelidade ou
 *    anti-repetição, e sozinho não cria carona nem classe A.
 */

export interface CompetitionMeasurement {
  productKey: string;
  mechanism?: string;
  collectedAt: string;
  /** Fonte do dado: coleta própria, referência monitorada ou terceiro comercial (ShoRadar). */
  sourceKind?: 'coleta-propria' | 'referencia' | 'terceiro-comercial';
  /** Shopee Vídeos: contagem de vídeos do produto/mecanismo, só quando medida. */
  shopeeVideoCount?: number;
  shopeeVideoViewsTotal?: number;
  shopeeVideoViewsMax?: number;
  /** Divulgadores/criadores promovendo o produto, só quando verificável. */
  affiliatesPromoting?: number;
  /** Referências monitoradas: nº de vídeos/posts e plays do mesmo produto/mecanismo. */
  referenceVideoCount?: number;
  referencePlaysTotal?: number;
  referencePlaysMax?: number;
  /** Janela em horas em que os vídeos de referência se espalharam (disseminação rápida satura). */
  spreadHours?: number;
}

export type SaturationLevel = 'livre' | 'moderado' | 'saturado' | 'hipersaturado' | 'nao-medido';
export type TractionSignal = 'forte' | 'media' | 'fraca' | 'nao-medido';

export interface CompetitionAssessment {
  productKey: string;
  /** true quando ao menos UMA fonte (Shopee Vídeos ou referências) foi medida. */
  measured: boolean;
  measuredShopeeVideos: boolean;
  measuredReferences: boolean;
  /** 0–100: quanto maior, mais oferta concorrente empurrando o produto. null = não medido. */
  supplyScore: number | null;
  saturation: SaturationLevel;
  /** Plays por vídeo (tração média por peça de oferta). null = não medido. */
  tractionPerVideo: number | null;
  traction: TractionSignal;
  /** Efeito na classe do motor de oportunidade: -2..+1 degraus. */
  classDelta: number;
  reasons: string[];
  missing: string[];
  assessedAt: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function assessCompetition(m: CompetitionMeasurement, now = new Date()): CompetitionAssessment {
  const measuredShopeeVideos = m.shopeeVideoCount !== undefined || m.shopeeVideoViewsTotal !== undefined || m.affiliatesPromoting !== undefined;
  const measuredReferences = m.referenceVideoCount !== undefined || m.referencePlaysTotal !== undefined;
  const measured = measuredShopeeVideos || measuredReferences;
  const missing: string[] = [];
  if (!measuredShopeeVideos) missing.push('Shopee Vídeos (nº de vídeos/views/divulgadores) não medido');
  if (!measuredReferences) missing.push('referências (nº de vídeos/plays do produto) não medido');
  if (!measured) {
    return {
      productKey: m.productKey, measured, measuredShopeeVideos, measuredReferences,
      supplyScore: null, saturation: 'nao-medido', tractionPerVideo: null, traction: 'nao-medido',
      classDelta: 0,
      reasons: ['concorrência/saturação ShôRadar NÃO MEDIDA — efeito neutro, sem bônus nem penalidade'],
      missing, assessedAt: now.toISOString(),
    };
  }

  // --- Oferta (supply): cada fonte medida soma a sua faixa; fonte não
  // medida não soma zero de mercado, simplesmente não entra.
  let supply = 0;
  const parts: string[] = [];
  if (m.shopeeVideoCount !== undefined) {
    const p = m.shopeeVideoCount >= 50 ? 34 : m.shopeeVideoCount >= 20 ? 26 : m.shopeeVideoCount >= 8 ? 18 : m.shopeeVideoCount >= 3 ? 10 : m.shopeeVideoCount >= 1 ? 4 : 0;
    supply += p; parts.push(`${m.shopeeVideoCount} vídeo(s) Shopee Vídeos (+${p})`);
  }
  if (m.shopeeVideoViewsTotal !== undefined) {
    const p = m.shopeeVideoViewsTotal >= 1_000_000 ? 16 : m.shopeeVideoViewsTotal >= 300_000 ? 12 : m.shopeeVideoViewsTotal >= 100_000 ? 8 : m.shopeeVideoViewsTotal >= 10_000 ? 4 : 1;
    supply += p; parts.push(`${m.shopeeVideoViewsTotal} views Shopee Vídeos (+${p})`);
  }
  if (m.affiliatesPromoting !== undefined) {
    const p = m.affiliatesPromoting >= 1000 ? 20 : m.affiliatesPromoting >= 200 ? 15 : m.affiliatesPromoting >= 50 ? 10 : m.affiliatesPromoting >= 11 ? 5 : 2;
    supply += p; parts.push(`${m.affiliatesPromoting} divulgador(es) (+${p})`);
  }
  if (m.referenceVideoCount !== undefined) {
    const p = m.referenceVideoCount >= 5 ? 22 : m.referenceVideoCount === 4 ? 18 : m.referenceVideoCount === 3 ? 14 : m.referenceVideoCount === 2 ? 8 : m.referenceVideoCount === 1 ? 3 : 0;
    supply += p; parts.push(`${m.referenceVideoCount} vídeo(s) de referência (+${p})`);
    if (m.referenceVideoCount >= 3 && m.spreadHours !== undefined && m.spreadHours <= 24) {
      supply += 8; parts.push(`disseminação rápida: ${m.referenceVideoCount} perfis em ≤24h (+8)`);
    }
  }
  if (m.referencePlaysTotal !== undefined) {
    const p = m.referencePlaysTotal >= 1_000_000 ? 14 : m.referencePlaysTotal >= 500_000 ? 10 : m.referencePlaysTotal >= 100_000 ? 6 : m.referencePlaysTotal >= 10_000 ? 3 : 1;
    supply += p; parts.push(`${m.referencePlaysTotal} plays de referência (+${p})`);
  }
  const supplyScore = Math.min(100, Math.round(supply));
  const saturation: SaturationLevel = supplyScore >= 70 ? 'hipersaturado' : supplyScore >= 45 ? 'saturado' : supplyScore >= 22 ? 'moderado' : 'livre';

  // --- Tração por oferta: plays dividido pelos vídeos medidos.
  const videos = (m.shopeeVideoCount ?? 0) + (m.referenceVideoCount ?? 0);
  const plays = (m.shopeeVideoViewsTotal ?? 0) + (m.referencePlaysTotal ?? 0);
  const tractionPerVideo = videos > 0 && plays > 0 ? Math.round(plays / videos) : null;
  const traction: TractionSignal = tractionPerVideo === null ? 'nao-medido'
    : tractionPerVideo >= 100_000 ? 'forte' : tractionPerVideo >= 25_000 ? 'media' : 'fraca';

  // --- Efeito em classe: saturado perde, hipersaturado perde 2,
  // tração forte com pouca oferta (livre) sobe 1. Moderado = neutro.
  let classDelta = 0;
  if (saturation === 'hipersaturado') classDelta = -2;
  else if (saturation === 'saturado') classDelta = -1;
  else if (saturation === 'livre' && traction === 'forte') classDelta = 1;

  const reasons = [
    `ShôRadar: oferta ${supplyScore}/100 (${saturation}) — ${parts.join('; ')}`,
    tractionPerVideo !== null
      ? `tração ${traction}: ~${tractionPerVideo} plays/vídeo`
      : 'tração por vídeo não medida (sem plays e vídeos na mesma fonte)',
    classDelta < 0 ? `saturação ${saturation}: perde ${Math.abs(classDelta)} classe(s) no motor de oportunidade`
      : classDelta > 0 ? 'tração forte com pouca oferta: sobe 1 classe no motor de oportunidade'
      : 'sem ajuste de classe pela concorrência',
  ];
  return {
    productKey: m.productKey, measured, measuredShopeeVideos, measuredReferences,
    supplyScore, saturation, tractionPerVideo, traction, classDelta,
    reasons, missing, assessedAt: now.toISOString(),
  };
}

export interface MetaAdMeasurement {
  productKey: string;
  collectedAt: string;
  /** Dias no ar do anúncio ativo mais longevo do produto/mecanismo (Biblioteca de Anúncios). */
  longestDaysRunning?: number;
  medianDaysRunning?: number;
  activeAdsCount?: number;
  advertisersCount?: number;
  libraryQuery?: string;
}

export type MetaAdTier = 'forte' | 'moderado' | 'fraco' | 'incipiente' | 'ausente' | 'nao-medido';

export interface MetaAdAssessment {
  productKey: string;
  measured: boolean;
  tier: MetaAdTier;
  /** Pontos agregados à demanda do motor de oportunidade (0–4, dentro do teto de 30). */
  demandPoints: number;
  /** true quando o sinal sustenta evidência de confiança (>=14 dias ou >=3 anunciantes com anúncio longevo). */
  countsAsEvidence: boolean;
  reasons: string[];
  assessedAt: string;
}

/**
 * Tempo no ar de anúncio Meta como sinal QUANTIFICADO de validação:
 * quem paga anúncio do mesmo produto há 30+ dias está vendendo —
 * validação paga sustentada. 14–29d moderado, 7–13d fraco, 1–6d
 * incipiente, medido sem anúncio ativo = ausente (neutro, não
 * penaliza), não medido = neutro + missingEvidence. Nunca substitui
 * portão: só agrega pontos/evidence ao motor de oportunidade.
 */
export function assessMetaAdSignal(m: MetaAdMeasurement, now = new Date()): MetaAdAssessment {
  const measured = m.longestDaysRunning !== undefined || m.activeAdsCount !== undefined;
  if (!measured) {
    return {
      productKey: m.productKey, measured, tier: 'nao-medido', demandPoints: 0, countsAsEvidence: false,
      reasons: ['tempo no ar de anúncio Meta NÃO MEDIDO — efeito neutro, sem bônus nem penalidade'],
      assessedAt: now.toISOString(),
    };
  }
  const days = m.longestDaysRunning ?? 0;
  let tier: MetaAdTier = 'ausente';
  let demandPoints = 0;
  if (days >= 30) { tier = 'forte'; demandPoints = 3; }
  else if (days >= 14) { tier = 'moderado'; demandPoints = 2; }
  else if (days >= 7) { tier = 'fraco'; demandPoints = 1; }
  else if (days >= 1) { tier = 'incipiente'; demandPoints = 0.5; }
  // Vários anunciantes sustentando anúncio longevo reforça a validação.
  if ((m.advertisersCount ?? 0) >= 3 && days >= 14) demandPoints = Math.min(4, demandPoints + 1);
  else if ((m.advertisersCount ?? 0) >= 3 && days >= 30) demandPoints = 4;
  const countsAsEvidence = days >= 14 || ((m.advertisersCount ?? 0) >= 3 && days >= 7);
  const reasons = [
    tier === 'ausente'
      ? 'Biblioteca de Anúncios medida: nenhum anúncio ativo do produto/mecanismo — sinal ausente, neutro'
      : `anúncio Meta há ${days}d no ar (mais longevo), ${m.activeAdsCount ?? '?'} ativo(s), ${m.advertisersCount ?? '?'} anunciante(s): validação paga ${tier}, +${demandPoints} demanda`,
  ];
  return { productKey: m.productKey, measured, tier, demandPoints: round1(demandPoints), countsAsEvidence, reasons, assessedAt: now.toISOString() };
}

export function parseCompetitionMeasurement(raw = ''): CompetitionMeasurement | null {
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v.productKey !== 'string' || typeof v.collectedAt !== 'string') return null;
    return v as CompetitionMeasurement;
  } catch { return null; }
}

export function parseMetaAdMeasurement(raw = ''): MetaAdMeasurement | null {
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v.productKey !== 'string' || typeof v.collectedAt !== 'string') return null;
    return v as MetaAdMeasurement;
  } catch { return null; }
}
