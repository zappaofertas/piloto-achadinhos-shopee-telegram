/**
 * Radar Shopee — fase 3 (motor de oportunidade).
 *
 * Agrega às fases 1–2 e aos critérios originais, sem substituí-los:
 * pisos, diferencial, fidelidade, cotas 70/20/10, anti-repetição,
 * tetos/cooldown e TTL continuam decidindo elegibilidade. Este motor
 * organiza a decisão em demanda 30, descoberta/saturação 25,
 * comercial 25 e editorial/distribuição 20; classifica A/B/C/D/E com
 * justificativa e confiança; separa aprovação comercial, editorial e
 * de distribuição (Telegram/Reel); e marca confirmar vs explorar na
 * proporção-alvo 75/25.
 *
 * Ausência de evidência nunca vira fato: sem disseminação, fonte,
 * identificação ou anúncio comparado, a confiança cai e a classe tem
 * teto. Produto comum forte da API pode ser B, mas não vira A sem
 * evidência externa/comercial adicional.
 */
import { differentialOf, isCommodityTitle, scoreBreakdown } from './scoring.js';
import type { MechanismResult, Offer } from './types.js';

export type OpportunityClass = 'A' | 'B' | 'C' | 'D' | 'E';
export type OpportunityType =
  | 'antecipada' | 'aceleracao' | 'carona-competitiva' | 'oferta-superior' | 'madura';
export type OpportunityConfidence = 'alta' | 'media' | 'baixa' | 'evidencia-insuficiente';
export type ApprovalStatus = 'aprovado' | 'monitorar' | 'rejeitado';
export type ExplorationMode = 'confirmar' | 'explorar';

export interface OpportunityApproval {
  status: ApprovalStatus;
  score: number;
  reasons: string[];
}

export interface OpportunityAssessment {
  total: number;
  dimensions: {
    demand: number;       // 0–30
    discovery: number;    // 0–25 (descoberta/espaço competitivo/saturação)
    commercial: number;   // 0–25
    editorial: number;    // 0–20 (editorial/distribuição)
  };
  classification: OpportunityClass;
  type: OpportunityType;
  /** Todos os tipos aplicáveis; `type` é o primário. */
  types: OpportunityType[];
  confidence: OpportunityConfidence;
  justification: string[];
  missingEvidence: string[];
  approvals: {
    commercial: OpportunityApproval;
    editorial: OpportunityApproval;
    distribution: {
      telegram: OpportunityApproval;
      reel: OpportunityApproval;
    };
  };
  exploration: {
    mode: ExplorationMode;
    targetConfirmPct: 75;
    targetExplorePct: 25;
    reason: string;
  };
  assessedAt: string;
}

export interface OpportunityContext {
  now?: Date;
  /** Posts anteriores do mesmo mecanismo (espaço competitivo interno). */
  mechanismPosts?: number;
  mechanismResult?: MechanismResult;
  priceHistory?: number[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export const OPPORTUNITY_THRESHOLDS = { A: 78, B: 62, C: 48, D: 35 } as const;
export const EXPLORATION_TARGET = { confirmPct: 75, explorePct: 25 } as const;

function classFromTotal(total: number): OpportunityClass {
  if (total >= OPPORTUNITY_THRESHOLDS.A) return 'A';
  if (total >= OPPORTUNITY_THRESHOLDS.B) return 'B';
  if (total >= OPPORTUNITY_THRESHOLDS.C) return 'C';
  if (total >= OPPORTUNITY_THRESHOLDS.D) return 'D';
  return 'E';
}
const CLASS_RANK: Record<OpportunityClass, number> = { A: 5, B: 4, C: 3, D: 2, E: 1 };
function capClass(cls: OpportunityClass, cap: OpportunityClass): OpportunityClass {
  return CLASS_RANK[cls] > CLASS_RANK[cap] ? cap : cls;
}

export function assessOpportunity(offer: Offer, context: OpportunityContext = {}): OpportunityAssessment {
  const now = context.now ?? new Date();
  const breakdown = offer.scoreComponents
    ? {
        desire: offer.scoreComponents.desire,
        proof: offer.scoreComponents.proof,
        commercial: offer.scoreComponents.commercial,
        freshnessRisk: offer.scoreComponents.freshnessRisk,
      }
    : scoreBreakdown({ ...offer, priceHistory: context.priceHistory, mechanismResult: context.mechanismResult, nowIso: now.toISOString() });
  const diff = differentialOf({ ...offer, priceHistory: context.priceHistory });
  const lane = offer.discoveryLane ?? (offer.validated && offer.validatedTier !== 'adjacent' ? 'validated' : 'core');
  const faithfulRide = Boolean(offer.validated && (offer.validatedTier === 'outlier' || offer.validatedTier === 'recent'));
  const dissemination = offer.radarDissemination;
  const velocity = offer.validatedIntervalPlaysPerHour ?? offer.validatedPlaysPerHour ?? dissemination?.playsPerHour ?? 0;
  const impulse = offer.validatedImpulseRatio ?? dissemination?.impulseRatio;
  const ageHours = offer.validatedAgeHours ?? dissemination?.ageHours;
  const intentRate = offer.radarPurchaseIntentRate ?? dissemination?.commentIntent.purchaseIntentRate;
  const intentScore = offer.radarCommentIntentScore ?? dissemination?.commentIntent.score;
  // ShôRadar (2026-12-23): concorrência/saturação medida e tempo no ar
  // de anúncio Meta agregam a este motor — sem substituir portões.
  const competition = offer.competition;
  const metaAd = offer.metaAdSignal;

  // --- Demanda e interesse (30): desejo/prova do score separado uma
  // vez, mais velocidade e intenção de compra externas quando reais.
  // Tempo no ar de anúncio Meta medido soma validação paga (0–4).
  const velocityPoints = velocity > 0 ? Math.min(4, Math.log10(velocity + 1) / Math.log10(2501) * 4) : 0;
  const intentPoints = intentRate !== undefined
    ? Math.min(3, intentRate * 6)
    : intentScore !== undefined ? Math.min(3, intentScore / 100 * 3) : 0;
  const metaAdPoints = metaAd?.measured ? metaAd.demandPoints : 0;
  const demand = round1(clamp(
    breakdown.desire / 35 * 16 + breakdown.proof / 25 * 10 + velocityPoints + intentPoints + metaAdPoints,
    0, 30,
  ));

  // --- Descoberta e oportunidade competitiva (25): saturação real da
  // fase 1 quando existe; sem ela, só espaço interno do mecanismo
  // (anti-repetição) como sinal parcial, nunca saturação de mercado.
  const mechanismPosts = context.mechanismPosts ?? 0;
  // ShôRadar medido tem precedência sobre a saturação da fase 1 para o
  // componente de saturação: livre rende o teto do componente, saturado
  // quase zera; NÃO MEDIDO mantém a régua anterior (neutro).
  const saturationPoints = competition?.measured
    ? competition.saturation === 'livre' ? 7
      : competition.saturation === 'moderado' ? 5
      : competition.saturation === 'saturado' ? 2 : 0.5
    : dissemination
    ? (100 - dissemination.saturationScore) / 100 * 7
    : mechanismPosts === 0 ? 5 : mechanismPosts === 1 ? 3.5 : 1.5;
  // Tração forte com pouca oferta medida: bônus de espaço competitivo.
  const tractionBonus = competition?.measured && competition.saturation === 'livre' && competition.traction === 'forte' ? 2 : 0;
  const sourcePoints = offer.radarSourceScore !== undefined
    ? offer.radarSourceScore / 100 * 6
    : faithfulRide ? 3 : 2;
  const momentumPoints = offer.validatedMomentumScore !== undefined
    ? clamp(offer.validatedMomentumScore, 0, 100) / 100 * 6
    : breakdown.freshnessRisk / 15 * 5;
  const identificationPoints = offer.identification
    ? (offer.identification.eligibleForValidatedPriority ? offer.identification.score / 100 * 3 : 0.5)
    : offer.listingComparison ? offer.listingComparison.score / 100 * 3 : 1.5;
  const noveltyPoints = lane === 'occasion' ? 2 : lane === 'validated' ? 1.5 : 1;
  const discovery = round1(clamp(
    saturationPoints + sourcePoints + momentumPoints + identificationPoints + noveltyPoints + tractionBonus,
    0, 25,
  ));

  // --- Rentabilidade e qualidade comercial (25): componente comercial
  // existente + anúncio superior da fase 2 quando comparado. Sem
  // comparação, desconto verificado vale mais que oficial provisório.
  const listingPoints = offer.listingComparison
    ? offer.listingComparison.score / 100 * 8
    : diff.discountVerified ? 5 : 3.5;
  const commercial = round1(clamp(breakdown.commercial / 25 * 17 + listingPoints, 0, 25));

  // --- Adequação editorial e distribuição (20): categorias do
  // diferencial com evidência independente; demonstração/uau pesam
  // para Reel, problema/especializado para Telegram/grupo.
  const categoryPoints: Record<string, number> = {
    uau: 4, problema: 3.5, demonstracao: 5, especializado: 3, comercial: 1,
  };
  let editorialRaw = diff.categories.reduce((sum, c) => sum + (categoryPoints[c] ?? 0), 0);
  if (diff.novelMechanism) editorialRaw += 2;
  if (offer.imageUrl) editorialRaw += 1;
  if (lane === 'occasion') editorialRaw += 1.5;
  else if (lane === 'validated') editorialRaw += 1;
  if (diff.batido && !diff.novelMechanism) editorialRaw -= 4;
  if (isCommodityTitle(offer.title)) editorialRaw -= 12;
  const editorial = round1(clamp(editorialRaw, 0, 20));

  const total = round1(demand + discovery + commercial + editorial);

  // --- Confiança: conta evidências independentes realmente presentes.
  const evidence: string[] = [];
  const missingEvidence: string[] = [];
  if (offer.radarSourceScore !== undefined) evidence.push('fonte classificada'); else missingEvidence.push('score de fonte');
  if (dissemination) evidence.push('disseminação/saturação'); else missingEvidence.push('disseminação/saturação de mercado');
  if ((dissemination?.commentIntent.sample ?? 0) >= 5 || intentRate !== undefined) evidence.push('intenção nos comentários');
  else missingEvidence.push('amostra de intenção nos comentários');
  if (offer.identification?.eligibleForValidatedPriority) evidence.push(`identificação ${offer.identification.level}`);
  else if (faithfulRide || offer.validatedTier === 'adjacent') missingEvidence.push('identificação forte/confirmada');
  if (offer.listingComparison) evidence.push('anúncio comparado'); else missingEvidence.push('comparação de anúncios');
  if (diff.discountVerified) evidence.push('desconto verificado por histórico');
  if (context.mechanismResult && context.mechanismResult.posts >= 3 &&
      (context.mechanismResult.clicks >= 30 || (context.mechanismResult.orders ?? 0) >= 3)) {
    evidence.push(`resultado oficial do mecanismo (${context.mechanismResult.clicks} cliques, ${context.mechanismResult.completedOrders ?? context.mechanismResult.sales} pedidos concluídos, calibração ${context.mechanismResult.calibration ?? 0})`);
  } else missingEvidence.push('resultado próprio (clique/pedido/comissão)');
  if (offer.sold > 0 && offer.rating > 0) evidence.push('prova comercial Shopee (vendas/nota)');
  if (competition?.measured) evidence.push(`concorrência/saturação ShôRadar medida (oferta ${competition.supplyScore}/100, ${competition.saturation})`);
  else missingEvidence.push('concorrência/saturação ShôRadar (não medido)');
  if (metaAd?.countsAsEvidence) evidence.push(`anúncio Meta longevo (${metaAd.tier}) — validação paga sustentada`);
  else if (!metaAd?.measured) missingEvidence.push('tempo no ar de anúncio Meta (não medido)');
  else missingEvidence.push(`tempo no ar de anúncio Meta fraco/ausente (${metaAd.tier})`);

  const confidence: OpportunityConfidence = evidence.length >= 5 ? 'alta'
    : evidence.length >= 3 ? 'media'
    : evidence.length >= 1 ? 'baixa'
    : 'evidencia-insuficiente';

  // --- Classe A–E com tetos por evidência/risco. E = eliminada;
  // D = não priorizar (segurar/monitorar, não encher fila por ela).
  let classification = classFromTotal(total);
  // ShôRadar: saturado PERDE classe (1–2 degraus, piso D — saturação
  // não elimina sozinha); tração forte com pouca oferta SOBE 1 degrau.
  // Aplicado ANTES dos tetos de evidência: teto continua vencendo.
  if (competition?.measured && competition.classDelta !== 0) {
    const order: OpportunityClass[] = ['E', 'D', 'C', 'B', 'A'];
    const idx = Math.max(1, Math.min(order.length - 1, order.indexOf(classification) + competition.classDelta));
    classification = order[idx];
  }
  if (isCommodityTitle(offer.title)) classification = 'E';
  if (offer.sourceDetail === 'manual' && offer.price <= 0) classification = capClass(classification, 'D');
  if (confidence === 'baixa' || confidence === 'evidencia-insuficiente') classification = capClass(classification, 'B');
  if (confidence === 'evidencia-insuficiente') classification = capClass(classification, 'C');
  if (diff.batido && !diff.novelMechanism && !faithfulRide) classification = capClass(classification, 'D');
  if (breakdown.desire < 20 && !faithfulRide) classification = capClass(classification, 'D');
  if (offer.validatedTier === 'adjacent') classification = capClass(classification, 'C');
  // Radar fase 5: fonte candidata nunca vira classe A sem prova acumulada.
  if (offer.expansionSourceStatus === 'candidate') classification = capClass(classification, 'B');

  // --- Tipo da oportunidade (primário + tags aplicáveis).
  const types: OpportunityType[] = [];
  const superiorListing = Boolean(offer.listingComparison &&
    offer.listingComparison.rank === 1 &&
    offer.listingComparison.candidatesConsidered > 1 &&
    offer.listingComparison.score >= 55);
  const accelerating = (impulse !== undefined && impulse >= 1.5 && velocity >= 500) || velocity >= 2500;
  const early = Boolean(
    (ageHours !== undefined && ageHours <= 24 && (dissemination?.independentSources ?? 1) <= 1 &&
      dissemination?.saturation !== 'alta') ||
    (offer.radarSourceRole === 'descobridora' && ageHours !== undefined && ageHours <= 72 &&
      (dissemination?.independentSources ?? 1) <= 2),
  );
  const mature = Boolean(
    (ageHours !== undefined && ageHours > 7 * 24) ||
    (competition?.measured && (competition.saturation === 'saturado' || competition.saturation === 'hipersaturado')) ||
    dissemination?.saturation === 'alta' ||
    (dissemination?.independentSources ?? 0) >= 4 ||
    (!faithfulRide && lane === 'core'),
  );
  if (superiorListing) types.push('oferta-superior');
  if (faithfulRide) types.push('carona-competitiva');
  if (accelerating) types.push('aceleracao');
  if (early) types.push('antecipada');
  if (mature || types.length === 0) types.push('madura');
  const type = types[0];

  // --- Aprovações separadas: comercial, editorial e distribuição
  // podem divergir (bom para Telegram ≠ bom para Reel ≠ lucrativo).
  const commercialApproval: OpportunityApproval = {
    status: classification === 'E' || commercial < 8 ? 'rejeitado' : commercial >= 15 ? 'aprovado' : 'monitorar',
    score: commercial,
    reasons: [
      `comercial ${commercial}/25 (desconto ${diff.discountVerified ? 'verificado' : 'oficial provisório'} ${Math.round(diff.verifiedDiscountPct)}%, comissão R$ ${offer.commission.toFixed(2)})`,
      ...(offer.listingComparison
        ? [`anúncio ${offer.listingComparison.rank}/${offer.listingComparison.candidatesConsidered}, score ${offer.listingComparison.score}/100`]
        : ['sem comparação de anúncios']),
    ],
  };
  const editorialApproval: OpportunityApproval = {
    status: classification === 'E' || editorial < 8 ? 'rejeitado' : editorial >= 12 ? 'aprovado' : 'monitorar',
    score: editorial,
    reasons: [
      `editorial ${editorial}/20; sinais independentes: ${diff.categories.join(', ') || 'nenhum'}`,
      ...(diff.batido ? [diff.novelMechanism ? 'mecanismo batido com mecanismo novo específico' : 'mecanismo batido sem mecanismo novo'] : []),
    ],
  };
  const telegramApproval: OpportunityApproval = {
    status: classification === 'E' || commercialApproval.status === 'rejeitado' || editorialApproval.status === 'rejeitado'
      ? 'rejeitado'
      : (classification === 'A' || classification === 'B') &&
          commercialApproval.status !== 'monitorar' && editorialApproval.status !== 'monitorar'
        ? 'aprovado'
        : 'monitorar',
    score: round1(commercial + editorial),
    reasons: [`classe ${classification}; comercial ${commercialApproval.status}, editorial ${editorialApproval.status}`],
  };
  const demonstrable = diff.categories.includes('demonstracao') || diff.categories.includes('uau');
  const reelApproval: OpportunityApproval = {
    status: classification === 'E' || !demonstrable || editorial < 10
      ? 'rejeitado'
      : editorial >= 14 && offer.imageUrl ? 'aprovado' : 'monitorar',
    score: editorial,
    reasons: [demonstrable
      ? 'demonstração/uau filmável presente; Reel review de uso real é o formato'
      : 'sem demonstração/uau filmável; não priorizar Reel'],
  };

  // --- Exploração 75/25: confirmar = core forte, carona fiel ou
  // anúncio superior; explorar = ocasião, adjacente, fonte nova/
  // descobridora, Shopee Vídeos ou mecanismo novo ainda em teste (C).
  // A cota 70/20/10 existente continua valendo por cima disto.
  let mode: ExplorationMode = 'confirmar';
  let explorationReason = 'confirmar/aprofundar: prova comercial ou carona fiel já presente';
  if (lane === 'occasion') { mode = 'explorar'; explorationReason = 'explorar ocasião/emoção/identidade dentro da cota de 10%'; }
  else if (offer.validatedTier === 'adjacent') { mode = 'explorar'; explorationReason = 'explorar adjacente como candidato comum, sem prioridade herdada'; }
  else if (offer.expansionPlatform && offer.expansionSourceStatus !== 'trusted') {
    mode = 'explorar';
    explorationReason = `explorar fonte expansão ${offer.expansionPlatform}/${offer.expansionSourceStatus ?? 'candidate'} dentro da cota pequena`;
  }
  else if (offer.discoverySource === 'shopee-videos' && !faithfulRide) { mode = 'explorar'; explorationReason = 'explorar fonte Shopee Vídeos sem carona fiel confirmada'; }
  else if (offer.radarSourceRole === 'descobridora' && (dissemination?.independentSources ?? 1) <= 1) {
    mode = 'explorar'; explorationReason = 'explorar descoberta antecipada de fonte descobridora';
  }
  // Mecanismo novo vindo da busca core Shopee é confirmar/aprofundar
  // demanda já provada no marketplace; exploração 25% é esforço em
  // ocasião, fonte nova/descobridora, Shopee Vídeos e adjacente — não
  // todo core sem post anterior, senão a trava estrangula o suprimento.
  if (superiorListing || (faithfulRide && (!offer.expansionPlatform || offer.expansionSourceStatus === 'trusted'))) {
    mode = 'confirmar';
    explorationReason = superiorListing
      ? 'confirmar/aprofundar: anúncio superior entre fiéis comparados'
      : 'confirmar/aprofundar: carona fiel de referência';
  }

  const justification = [
    `demanda ${demand}/30 (desejo ${Math.round(breakdown.desire)}/35, prova ${Math.round(breakdown.proof)}/25${velocity ? `, ${Math.round(velocity)} plays/h` : ''}${intentRate !== undefined ? `, intenção ${Math.round(intentRate * 100)}%` : ''})`,
    `descoberta ${discovery}/25 (${dissemination ? `saturação ${dissemination.saturation}, ${dissemination.independentSources} fonte(s) independente(s)` : `sem disseminação medida; mecanismo com ${mechanismPosts} post(s) anterior(es)`})`,
    ...(competition ? competition.reasons.map((r) => `concorrência: ${r}`) : ['concorrência: ShôRadar não medido']),
    ...(metaAd ? metaAd.reasons.map((r) => `Meta Ads: ${r}`) : ['Meta Ads: tempo no ar não medido']),
    `comercial ${commercial}/25; editorial ${editorial}/20`,
    `classe ${classification} (${total}/100), tipo ${type}, confiança ${confidence}`,
    `aprovações: comercial ${commercialApproval.status}, editorial ${editorialApproval.status}, Telegram ${telegramApproval.status}, Reel ${reelApproval.status}`,
  ];

  return {
    total,
    dimensions: { demand, discovery, commercial, editorial },
    classification,
    type,
    types,
    confidence,
    justification,
    missingEvidence,
    approvals: {
      commercial: commercialApproval,
      editorial: editorialApproval,
      distribution: { telegram: telegramApproval, reel: reelApproval },
    },
    exploration: {
      mode,
      targetConfirmPct: EXPLORATION_TARGET.confirmPct,
      targetExplorePct: EXPLORATION_TARGET.explorePct,
      reason: explorationReason,
    },
    assessedAt: now.toISOString(),
  };
}

/**
 * Trava da exploração 75/25 numa janela rolante (postados recentes +
 * fila). Só segura exploração fraca (C/D): A/B e carona fiel nunca são
 * bloqueados por ela, e com fila postável curta (<3) a trava abre para
 * não parar o canal — o desvio fica registrado no modo/justificativa.
 * Tolerância de 1 slot evita travar janela pequena. Não substitui a
 * cota de descoberta 70/20/10 nem anti-repetição/tetos.
 */
export function explorationQuotaReason(
  candidate: Offer,
  window: { opportunity?: OpportunityAssessment }[],
  opts: { postableQueue?: number } = {},
): string | null {
  const opp = candidate.opportunity;
  if (!opp || opp.exploration.mode !== 'explorar') return null;
  if (opp.classification === 'A' || opp.classification === 'B') return null;
  if (candidate.validated && candidate.validatedTier !== 'adjacent') return null;
  if ((opts.postableQueue ?? 99) < 3) return null;
  const known = window.filter((o) => o.opportunity);
  if (known.length < 8) return null;
  const explore = known.filter((o) => o.opportunity!.exploration.mode === 'explorar').length + 1;
  const total = known.length + 1;
  const max = Math.ceil(total * EXPLORATION_TARGET.explorePct / 100) + 1;
  return explore > max
    ? `exploração 75/25: ${explore}/${total} acima de 25% (candidato ${opp.classification} de exploração segurado; confirmar/aprofundar primeiro)`
    : null;
}

export function opportunityClassRank(cls?: OpportunityClass): number {
  return cls ? CLASS_RANK[cls] : 0;
}
