/**
 * Radar Shopee — fase 2 (identificação e anúncio superior).
 *
 * Agrega aos critérios originais, sem substituí-los. A identificação
 * separa categoria/provável/forte/confirmado usando forma, mecanismo,
 * imagem/descrição e características distintivas. Adjacente sem
 * correspondência forte nunca herda prioridade de carona.
 *
 * A comparação de anúncios só pontua dado real presente na oferta.
 * Campo ausente entra em missingFields e reduz completude; nunca é
 * estimado como frete grátis, estoque alto, prazo curto ou vendedor bom.
 */
import type { Offer } from './types.js';

export type IdentificationLevel = 'categoria' | 'provavel' | 'forte' | 'confirmado';
export type EvidenceState = 'match' | 'mismatch' | 'unknown';

export interface ProductEvidence {
  title?: string;
  category?: string;
  form?: string;
  mechanism?: string;
  imageDescription?: string;
  description?: string;
  distinctiveFeatures?: string[];
}

export interface CandidateEvidence extends ProductEvidence {
  /** Checks visuais/descrição feitos pela rotina; null/ausente = não conferido. */
  checks?: {
    form?: boolean | null;
    mechanism?: boolean | null;
    imageDescription?: boolean | null;
    category?: boolean | null;
  };
  /** Características distintivas explicitamente vistas no anúncio. */
  observedFeatures?: string[];
  /** Características explicitamente ausentes/conflitantes no anúncio. */
  conflictingFeatures?: string[];
}

export interface IdentificationAssessment {
  level: IdentificationLevel;
  score: number;
  eligibleForValidatedPriority: boolean;
  checks: {
    category: EvidenceState;
    form: EvidenceState;
    mechanism: EvidenceState;
    imageDescription: EvidenceState;
    distinctiveFeatures: EvidenceState;
  };
  matchedFeatures: string[];
  missingFeatures: string[];
  conflictingFeatures: string[];
  reasons: string[];
}

const norm = (s = '') => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s = '') => new Set(norm(s).split(' ').filter(t => t.length >= 3));
const STOP = new Set(['para','com','sem','uma','uns','das','dos','que','por','produto','anuncio','shopee']);

function phraseInText(phrase: string, text: string): boolean {
  const p = norm(phrase), t = ` ${norm(text)} `;
  if (!p) return false;
  if (t.includes(` ${p} `)) return true;
  const pt = [...tokens(p)].filter(x => !STOP.has(x));
  if (!pt.length) return false;
  const tt = tokens(text);
  return pt.every(x => tt.has(x));
}

function textState(reference: string | undefined, candidateText: string): EvidenceState {
  if (!reference?.trim()) return 'unknown';
  return phraseInText(reference, candidateText) ? 'match' : 'unknown';
}

function checkState(value: boolean | null | undefined): EvidenceState {
  return value === true ? 'match' : value === false ? 'mismatch' : 'unknown';
}

function mergeState(a: EvidenceState, b: EvidenceState): EvidenceState {
  if (a === 'mismatch' || b === 'mismatch') return 'mismatch';
  if (a === 'match' || b === 'match') return 'match';
  return 'unknown';
}

/**
 * Avalia correspondência. Texto do título/descrição pode provar presença,
 * mas ausência de palavra não prova divergência. Divergência exige check
 * explícito false ou característica conflitante registrada pela rotina.
 */
export function assessIdentification(
  reference: ProductEvidence,
  candidate: CandidateEvidence,
): IdentificationAssessment {
  const candidateText = [
    candidate.title, candidate.category, candidate.form, candidate.mechanism,
    candidate.imageDescription, candidate.description,
    ...(candidate.observedFeatures ?? []), ...(candidate.distinctiveFeatures ?? []),
  ].filter(Boolean).join(' ');

  const checks = {
    category: mergeState(checkState(candidate.checks?.category), textState(reference.category, candidateText)),
    form: mergeState(checkState(candidate.checks?.form), textState(reference.form, candidateText)),
    mechanism: mergeState(checkState(candidate.checks?.mechanism), textState(reference.mechanism, candidateText)),
    imageDescription: mergeState(
      checkState(candidate.checks?.imageDescription),
      textState(reference.imageDescription, candidateText),
    ),
    distinctiveFeatures: 'unknown' as EvidenceState,
  };

  const referenceFeatures = [...new Set((reference.distinctiveFeatures ?? []).map(x => x.trim()).filter(Boolean))];
  const observed = candidate.observedFeatures ?? [];
  const conflicting = [...new Set((candidate.conflictingFeatures ?? []).map(x => x.trim()).filter(Boolean))];
  const matchedFeatures = referenceFeatures.filter(f =>
    observed.some(o => norm(o) === norm(f)) || phraseInText(f, candidateText));
  const missingFeatures = referenceFeatures.filter(f => !matchedFeatures.includes(f));
  checks.distinctiveFeatures = conflicting.length
    ? 'mismatch'
    : referenceFeatures.length && matchedFeatures.length === referenceFeatures.length
      ? 'match'
      : matchedFeatures.length
        ? 'match'
        : 'unknown';

  let score = 0;
  if (checks.category === 'match') score += 10;
  if (checks.form === 'match') score += 25;
  if (checks.mechanism === 'match') score += 30;
  if (checks.imageDescription === 'match') score += 20;
  if (referenceFeatures.length) score += Math.round(15 * matchedFeatures.length / referenceFeatures.length);
  else if (checks.form === 'match' && checks.mechanism === 'match' && checks.imageDescription === 'match') score += 10;
  if (Object.values(checks).includes('mismatch')) score = Math.min(score, 35);

  const hardMismatch = checks.form === 'mismatch' || checks.mechanism === 'mismatch' ||
    checks.imageDescription === 'mismatch' || conflicting.length > 0;
  const coreMatches = [checks.form, checks.mechanism, checks.imageDescription]
    .filter(x => x === 'match').length;

  let level: IdentificationLevel = 'categoria';
  if (!hardMismatch && checks.form === 'match' && checks.mechanism === 'match' &&
      checks.imageDescription === 'match' && matchedFeatures.length >= 2 && score >= 90) {
    level = 'confirmado';
  } else if (!hardMismatch && checks.form === 'match' && checks.mechanism === 'match' &&
      (checks.imageDescription === 'match' || matchedFeatures.length >= 1) && score >= 70) {
    level = 'forte';
  } else if (!hardMismatch && (coreMatches >= 1 || matchedFeatures.length >= 1) && score >= 25) {
    level = 'provavel';
  }

  const reasons: string[] = [];
  if (hardMismatch) reasons.push('divergência explícita de forma/mecanismo/imagem ou característica conflitante');
  if (level === 'confirmado') reasons.push('forma+mecanismo+imagem/descrição e 2+ características distintivas conferem');
  else if (level === 'forte') reasons.push('forma+mecanismo conferem com imagem/descrição ou característica distintiva');
  else if (level === 'provavel') reasons.push('sinais parciais; insuficiente para herdar prioridade validada');
  else reasons.push('apenas categoria/semelhança genérica; adjacente comum');
  if (missingFeatures.length) reasons.push(`características não provadas: ${missingFeatures.join(', ')}`);

  return {
    level,
    score: Math.max(0, Math.min(100, score)),
    eligibleForValidatedPriority: level === 'forte' || level === 'confirmado',
    checks,
    matchedFeatures,
    missingFeatures,
    conflictingFeatures: conflicting,
    reasons,
  };
}

export interface ListingComparison {
  score: number;
  rank: number;
  candidatesConsidered: number;
  finalPrice: number;
  finalPriceKnown: boolean;
  dataCompleteness: number;
  components: {
    finalPrice: number;
    rating: number;
    sold: number;
    commission: number;
    seller: number;
    shippingDelivery: number;
    stockVariantsPresentation: number;
  };
  missingFields: string[];
  reasons: string[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function relativeInverse(value: number, values: number[]): number {
  const min = Math.min(...values), max = Math.max(...values);
  if (!Number.isFinite(value) || max <= min) return 1;
  return clamp01(1 - (Math.log1p(value) - Math.log1p(min)) / (Math.log1p(max) - Math.log1p(min)));
}
function relativeDirect(value: number, values: number[]): number {
  const min = Math.min(...values), max = Math.max(...values);
  if (!Number.isFinite(value) || max <= min) return value > 0 ? 1 : 0;
  return clamp01((Math.log1p(value) - Math.log1p(min)) / (Math.log1p(max) - Math.log1p(min)));
}

/**
 * Score de anúncio superior entre anúncios do mesmo produto.
 * Preço final usa frete só quando shippingFee é dado real. Comissão usa
 * R$ por venda (não soma taxa de novo). Vendedor usa shopType/shopName/
 * sellerRating apenas quando presentes. Estoque/variantes/apresentação
 * idem. Ausência reduz completude, sem virar valor inventado.
 */
export function compareListings(offers: Offer[]): Map<string, ListingComparison> {
  const finalPrices = offers.map(o => o.price + (o.shippingFee ?? 0));
  const commissions = offers.map(o => o.commission > 0 ? o.commission : o.price * (o.commissionRate || 0) / 100);
  const soldValues = offers.map(o => Math.max(0, o.sold || 0));
  const raw = offers.map((o, i) => {
    const missingFields: string[] = [];
    if (o.shippingFee === undefined) missingFields.push('frete');
    if (o.deliveryDaysMin === undefined && o.deliveryDaysMax === undefined) missingFields.push('prazo');
    if (!o.shopName && !o.shopType && o.sellerRating === undefined) missingFields.push('vendedor');
    if (o.stock === undefined) missingFields.push('estoque');
    if (o.variantsCount === undefined && o.variantPriceMax === undefined) missingFields.push('variantes');
    if (o.presentationScore === undefined && !o.imageUrl) missingFields.push('apresentacao');

    const finalPrice = round1(30 * relativeInverse(finalPrices[i], finalPrices));
    const rating = round1(15 * clamp01(((o.rating || 0) - 4) / 1));
    const sold = round1(15 * (0.55 * clamp01(Math.log10(Math.max(0, o.sold || 0) + 1) / 4) +
      0.45 * relativeDirect(Math.max(0, o.sold || 0), soldValues)));
    const commission = round1(15 * (0.6 * clamp01(Math.log10(Math.max(0, commissions[i]) + 1) / 1.3) +
      0.4 * relativeDirect(Math.max(0, commissions[i]), commissions)));

    let seller = 0;
    const shopType = norm(o.shopType ?? '');
    if (/official|oficial|mall/.test(shopType)) seller += 3;
    else if (/preferred|preferencial|star/.test(shopType)) seller += 2;
    else if (o.shopName) seller += 1;
    if (o.sellerRating !== undefined) seller += 2 * clamp01((o.sellerRating - 4) / 1);
    seller = round1(Math.min(5, seller));

    let shippingDelivery = 0;
    if (o.shippingFee !== undefined) shippingDelivery += o.shippingFee <= 0 ? 5 : 5 * relativeInverse(o.shippingFee, offers.map(x => x.shippingFee ?? o.shippingFee!));
    const delivery = o.deliveryDaysMax ?? o.deliveryDaysMin;
    if (delivery !== undefined) shippingDelivery += 5 * clamp01(1 - Math.max(0, delivery - 2) / 12);
    shippingDelivery = round1(Math.min(10, shippingDelivery));

    let stockVariantsPresentation = 0;
    if (o.stock !== undefined) stockVariantsPresentation += o.stock > 0 ? 2 : 0;
    if (o.variantsCount !== undefined) stockVariantsPresentation += Math.min(1.5, o.variantsCount / 4);
    else if (o.variantPriceMax !== undefined && o.variantPriceMin !== undefined) {
      stockVariantsPresentation += o.variantPriceMax > o.variantPriceMin ? 1 : 1.5;
    }
    if (o.presentationScore !== undefined) stockVariantsPresentation += 1.5 * clamp01(o.presentationScore / 100);
    else if (o.imageUrl) stockVariantsPresentation += 1;
    stockVariantsPresentation = round1(Math.min(5, stockVariantsPresentation));

    const components = { finalPrice, rating, sold, commission, seller, shippingDelivery, stockVariantsPresentation };
    const score = round1(Object.values(components).reduce((a, b) => a + b, 0));
    const dataCompleteness = round1(100 * (1 - missingFields.length / 6));
    const reasons = [
      `preço final ${o.shippingFee === undefined ? 'sem frete conhecido' : 'com frete real'} R$ ${finalPrices[i].toFixed(2)}`,
      `nota ${o.rating || 'ausente'}; vendidos ${o.sold || 0}; comissão R$ ${commissions[i].toFixed(2)}`,
      ...(missingFields.length ? [`sem dado real: ${missingFields.join(', ')}`] : []),
    ];
    return { itemId: o.itemId, score, finalPrice: finalPrices[i], dataCompleteness, components, missingFields, reasons };
  });

  const ranked = [...raw].sort((a, b) => b.score - a.score || a.finalPrice - b.finalPrice || a.itemId.localeCompare(b.itemId));
  const out = new Map<string, ListingComparison>();
  ranked.forEach((r, idx) => out.set(r.itemId, {
    score: r.score,
    rank: idx + 1,
    candidatesConsidered: offers.length,
    finalPrice: Math.round(r.finalPrice * 100) / 100,
    finalPriceKnown: !r.missingFields.includes('frete'),
    dataCompleteness: r.dataCompleteness,
    components: r.components,
    missingFields: r.missingFields,
    reasons: r.reasons,
  }));
  return out;
}

export function parseCandidateEvidence(raw = ''): Record<string, CandidateEvidence> {
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x && typeof x === 'object')) as Record<string, CandidateEvidence>;
  } catch { return {}; }
}
