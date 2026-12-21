/**
 * Radar Shopee — fase 5 (expansão controlada de fontes).
 *
 * Agrega TikTok, Shopee Vídeos, Telegram público e tendências por
 * necessidade sem apagar critérios originais nem inflar evidência fraca:
 * tendência/Telegram nunca validam produto; fonte candidata demonstrada
 * tem teto recente fiel; outlier exige fonte em probation/trusted,
 * demonstração, fidelidade e performance/intenção reais. Anti-cópia,
 * saturação, anti-repetição e pisos continuam valendo no ciclo.
 */
import type { ValidatedTier } from './types.js';
import type { SourceRole } from './radar.js';

export type ExpansionPlatform =
  | 'tiktok'
  | 'shopee-videos'
  | 'telegram-public'
  | 'google-trends'
  | 'pinterest'
  | 'tiktok-creative-center';
export type ExpansionSourceStatus = 'candidate' | 'probation' | 'trusted' | 'paused';
export type ExpansionEvidenceKind =
  | 'demonstrated-product'
  | 'dissemination'
  | 'price-signal'
  | 'trend-need'
  | 'search-demand'
  | 'creative-format';

export interface ExpansionSource {
  id: string;
  platform: ExpansionPlatform;
  handle: string;
  role: SourceRole;
  categories: string[];
  needs: string[];
  status: ExpansionSourceStatus;
  maxCandidatesPerDay: number;
  cadence: string;
  access: string;
  limitations: string[];
  priors: {
    antecedence: number;
    relativePerformance: number;
    commentIntent: number;
    originality: number;
    diversityQuality: number;
    consistency: number;
    community: number;
  };
  confidence: 'baixa';
  observedAt: string;
  evidenceNote: string;
}

export interface ExpansionSourcePerformance {
  observations: number;
  faithfulCandidates: number;
  fidelityFailures: number;
  strongSignals: number;
  purchaseIntentRate?: number;
  negativeRate?: number;
  highSaturationRate?: number;
  posts?: number;
  clicks?: number;
  orders?: number;
  approvedCommission?: number;
  status?: ExpansionSourceStatus;
  lastObservedAt?: string;
  updatedAt?: string;
}

export interface ExpansionSignalAssessment {
  platform: ExpansionPlatform;
  sourceStatus: ExpansionSourceStatus;
  evidenceKind: ExpansionEvidenceKind;
  tierCap: ValidatedTier;
  exploration: boolean;
  reasons: string[];
}

const S = (
  id: string,
  platform: ExpansionPlatform,
  handle: string,
  role: SourceRole,
  categories: string[],
  needs: string[],
  cadence: string,
  access: string,
  limitations: string[],
  priors: number[],
  evidenceNote: string,
): ExpansionSource => ({
  id,
  platform,
  handle,
  role,
  categories,
  needs,
  status: 'candidate',
  maxCandidatesPerDay: 1,
  cadence,
  access,
  limitations,
  priors: {
    antecedence: priors[0],
    relativePerformance: priors[1],
    commentIntent: priors[2],
    originality: priors[3],
    diversityQuality: priors[4],
    consistency: priors[5],
    community: priors[6],
  },
  confidence: 'baixa',
  observedAt: '2026-12-21',
  evidenceNote,
});

const SOCIAL_LIMITS = [
  'views/comentários são audiência social, não vendas Shopee',
  'sem API pública confiável para intenção completa; amostra manual/datada',
  'não copiar hook, capa, texto ou criativo',
];
const TREND_LIMITS = [
  'busca/tendência não é venda nem prova de preço/comissão no Brasil',
  'sinal agrupado por necessidade; produto só entra por busca Shopee fiel e pisos do robô',
  'nunca valida produto sozinho',
];

export const EXPANSION_SOURCES: ExpansionSource[] = [
  S('tiktok:achadinhos_shopee101097', 'tiktok', 'achadinhos_shopee101097', 'demonstradora',
    ['casa', 'cozinha', 'limpeza'], ['limpeza-sem-esforco', 'cozinha-compacta'],
    'coleta pública diária', 'busca pública/coletor terceiro', SOCIAL_LIMITS,
    [.65, .7, .55, .6, .65, .6, .55],
    'Candidato inicial da coleta pública de afiliados Shopee no TikTok; sem resultado próprio Zappa.'),
  S('tiktok:huangjj054', 'tiktok', 'huangjj054', 'demonstradora',
    ['gadget', 'casa'], ['casa-pequena-organizada', 'limpeza-sem-esforco'],
    'coleta pública diária', 'busca pública/coletor terceiro', SOCIAL_LIMITS,
    [.6, .65, .5, .6, .6, .55, .5],
    'Candidato inicial; exige demonstração e fidelidade antes de qualquer prioridade.'),
  S('tiktok:meusachados_br1', 'tiktok', 'meusachados_br1', 'descobridora',
    ['achadinhos', 'casa'], ['cozinha-compacta', 'presente-ultima-hora'],
    'coleta pública diária', 'busca pública/coletor terceiro', SOCIAL_LIMITS,
    [.6, .6, .55, .55, .65, .6, .55],
    'Candidato inicial; performance isolada não vira outlier.'),
  S('tiktok:renataclavery02', 'tiktok', 'renataclavery02', 'especialista',
    ['casa', 'organizacao'], ['casa-pequena-organizada', 'autocuidado-pratico'],
    'coleta pública diária', 'busca pública/coletor terceiro', SOCIAL_LIMITS,
    [.55, .6, .55, .6, .7, .6, .5],
    'Candidato inicial; sobe só por intenção, fidelidade e resultado.'),
  S('shopee-videos:feed-br', 'shopee-videos', 'feed-br', 'demonstradora',
    ['casa', 'limpeza', 'organizacao', 'reparo'],
    ['limpeza-sem-esforco', 'casa-pequena-organizada', 'cozinha-compacta'],
    'coleta pública diária', 'app/web público e análises terceiras',
    [
      'API de afiliados não expõe feed, views datadas por vídeo, vendas do vídeo nem divulgadores',
      'views públicas podem ser vitalícias; vendidos do anúncio não são venda causada pelo vídeo',
      'ticket mediano baixo observado exige filtro de diferencial e comissão',
    ],
    [.7, .75, .6, .65, .7, .65, .6],
    'Coleta inicial: utilitário de casa/limpeza/organização/reparo domina topo público; saturação alta em mecanismos óbvios.'),
  S('telegram:ofertasshopeebra', 'telegram-public', 'ofertasshopeebra', 'distribuidora',
    ['ofertas', 'shopee'], ['preco-e-cupom'],
    'leitura pública diária', 'canal/diretório público',
    ['disseminação/preço, não descoberta original', 'membros não equivalem alcance nem intenção de compra', 'nunca copiar texto/link'],
    [.35, .45, .25, .3, .55, .7, .7],
    'Diretório público observou cerca de 81,2 mil membros; sinal apenas de disseminação.'),
  S('telegram:economizandonascompras', 'telegram-public', 'economizandonascompras', 'distribuidora',
    ['ofertas', 'cupom'], ['preco-e-cupom'],
    'leitura pública diária', 'canal/diretório público',
    ['disseminação/preço, não descoberta original', 'sem comentários comparáveis a rede social', 'nunca copiar texto/link'],
    [.35, .4, .25, .3, .55, .65, .6],
    'Candidato de disseminação; sempre adjacente comum.'),
  S('telegram:achadosfox', 'telegram-public', 'achadosfox', 'amplificadora',
    ['achadinhos', 'ofertas'], ['preco-e-cupom', 'presente-ultima-hora'],
    'leitura pública diária', 'canal/diretório público',
    ['disseminação/preço, não descoberta original', 'tamanho do canal não prova alcance', 'nunca copiar texto/link'],
    [.4, .45, .3, .35, .55, .65, .55],
    'Candidato de disseminação; sempre adjacente comum.'),
  S('telegram:shopachadinhos', 'telegram-public', 'shopachadinhos', 'distribuidora',
    ['achadinhos', 'shopee'], ['preco-e-cupom'],
    'leitura pública diária', 'canal/diretório público',
    ['disseminação/preço, não descoberta original', 'sem intenção comparável', 'nunca copiar texto/link'],
    [.35, .4, .25, .3, .5, .6, .55],
    'Candidato de disseminação; sempre adjacente comum.'),
  S('google-trends:br', 'google-trends', 'br', 'observadora-comercial',
    ['busca', 'necessidades'], ['volta-as-aulas', 'presente-ultima-hora', 'casa-pequena-organizada'],
    'leitura diária/semanal', 'Google oficial e espelhos públicos',
    TREND_LIMITS, [.55, .5, .35, .5, .7, .65, .5],
    'Coleta inicial: topo diário era notícia/esporte/clima; lista oficial anual ajuda necessidade, não produto validado.'),
  S('pinterest:predicts-br', 'pinterest', 'predicts-br', 'observadora-comercial',
    ['decoracao', 'identidade', 'casa'], ['decoracao-afetiva', 'casa-pequena-organizada'],
    'leitura semanal/mensal', 'Pinterest Predicts oficial',
    [...TREND_LIMITS, 'crescimento percentual sem volume absoluto e sem recorte Brasil suficiente'],
    [.5, .45, .3, .65, .75, .5, .45],
    'Predicts é hipótese estética/de necessidade; nunca validação comercial brasileira.'),
  S('tiktok-creative-center:br', 'tiktok-creative-center', 'br', 'observadora-comercial',
    ['formato', 'hashtag', 'necessidades'], ['volta-as-aulas', 'autocuidado-pratico', 'casa-pequena-organizada'],
    'leitura diária/semanal', 'Creative Center quando acessível; espelhos rotulados como terceiro',
    [...TREND_LIMITS, 'hashtag não é produto nem intenção; campanha paga/sazonal distorce'],
    [.6, .55, .35, .55, .65, .6, .55],
    'Coleta inicial via terceiro citando Creative Center; sinal de formato/necessidade apenas.'),
];

export const expansionSourceById = (id = '') =>
  EXPANSION_SOURCES.find((s) => s.id === id.trim().toLowerCase());
export const expansionSourceByHandle = (platform: string, handle = '') => {
  const clean = handle.trim().toLowerCase().replace(/^@/, '');
  return EXPANSION_SOURCES.find((s) => s.platform === platform && s.handle === clean);
};
export const isExpansionPlatform = (value: string): value is ExpansionPlatform =>
  ['tiktok', 'shopee-videos', 'telegram-public', 'google-trends', 'pinterest', 'tiktok-creative-center'].includes(value);

const STATUS_CAP: Record<ExpansionSourceStatus, number> = {
  candidate: 69,
  probation: 79,
  trusted: 100,
  paused: 0,
};

export function expansionSourceScore(
  source: ExpansionSource,
  observed?: Partial<ExpansionSource['priors']>,
  status: ExpansionSourceStatus = source.status,
) {
  const weights = {
    antecedence: 25,
    relativePerformance: 20,
    commentIntent: 15,
    originality: 15,
    diversityQuality: 10,
    consistency: 10,
    community: 5,
  } as const;
  const components = {} as Record<keyof typeof weights, number>;
  let total = 0;
  for (const key of Object.keys(weights) as (keyof typeof weights)[]) {
    const value = Math.max(0, Math.min(1, observed?.[key] ?? source.priors[key]));
    components[key] = Math.round(value * weights[key] * 10) / 10;
    total += components[key];
  }
  return {
    total: Math.min(STATUS_CAP[status], Math.round(total * 10) / 10),
    rawTotal: Math.round(total * 10) / 10,
    cap: STATUS_CAP[status],
    components,
    confidence: observed ? 'media' : 'baixa',
    status,
  };
}

export function assessExpansionSourcePromotion(
  source: ExpansionSource,
  perf: ExpansionSourcePerformance,
): { status: ExpansionSourceStatus; missing: string[]; reasons: string[] } {
  const observations = perf.observations ?? 0;
  const faithful = perf.faithfulCandidates ?? 0;
  const failures = perf.fidelityFailures ?? 0;
  const fidelityRate = observations ? faithful / observations : 0;
  const missing: string[] = [];
  const reasons: string[] = [];

  if (observations >= 3 && (fidelityRate < 0.34 || failures >= 3)) {
    return { status: 'paused', missing, reasons: ['falhas repetidas de fidelidade'] };
  }
  if ((perf.negativeRate ?? 0) > 0.3 && observations >= 3) {
    return { status: 'paused', missing, reasons: ['intenção negativa alta'] };
  }

  const probationChecks: [boolean, string][] = [
    [observations >= 3, '3 observações'],
    [faithful >= 2, '2 candidatos fiéis'],
    [fidelityRate >= 0.5, 'fidelidade ≥50%'],
    [(perf.purchaseIntentRate ?? 0) >= 0.25 || (perf.strongSignals ?? 0) >= 1, 'intenção ≥25% ou sinal forte'],
    [(perf.negativeRate ?? 0) <= 0.15, 'intenção negativa ≤15%'],
    [(perf.highSaturationRate ?? 0) <= 0.5, 'saturação alta em no máximo metade'],
  ];
  for (const [ok, label] of probationChecks) if (!ok) missing.push(label);
  if (missing.length) return { status: 'candidate', missing, reasons: ['ainda sem prova para probation'] };

  const hasOwnResult =
    (perf.posts ?? 0) >= 3 &&
    ((perf.clicks ?? 0) >= 30 || (perf.orders ?? 0) >= 3);
  const trustedChecks: [boolean, string][] = [
    [observations >= 8, '8 observações'],
    [faithful >= 5, '5 candidatos fiéis'],
    [(perf.strongSignals ?? 0) >= 2, '2 sinais fortes'],
    [(perf.purchaseIntentRate ?? 0) >= 0.3, 'intenção ≥30%'],
    [hasOwnResult, 'resultado próprio com amostra mínima (3+ posts e 30+ cliques ou 3+ pedidos)'],
  ];
  const trustedMissing = trustedChecks.filter(([ok]) => !ok).map(([, label]) => label);
  if (!trustedMissing.length) {
    return { status: 'trusted', missing: [], reasons: ['desempenho, intenção, fidelidade e resultado próprio comprovados'] };
  }
  return {
    status: 'probation',
    missing: trustedMissing,
    reasons: ['probation por desempenho/intenção/fidelidade; trusted exige resultado próprio'],
  };
}

export interface TrendNeed {
  id: string;
  label: string;
  terms: string[];
  suggestedKeywords: string[];
}
export const TREND_NEEDS: TrendNeed[] = [
  { id: 'limpeza-sem-esforco', label: 'Limpeza sem esforço', terms: ['limpeza', 'mancha', 'estofado', 'escova eletrica', 'removedor', 'percarbonato'], suggestedKeywords: ['escova elétrica limpeza', 'removedor manchas estofado', 'limpador elétrico'] },
  { id: 'cozinha-compacta', label: 'Cozinha compacta', terms: ['cozinha', 'alho', 'liquidificador portatil', 'descascador', 'fatiador', 'air fryer'], suggestedKeywords: ['descascador elétrico', 'processador manual compacto', 'fatiador legumes'] },
  { id: 'casa-pequena-organizada', label: 'Casa pequena organizada', terms: ['organizador', 'potes organizadores', 'apartamento pequeno', 'armario', 'prateleira'], suggestedKeywords: ['organizador dobrável', 'prateleira sem furo', 'caixa organizadora'] },
  { id: 'presente-ultima-hora', label: 'Presente de última hora', terms: ['presente', 'natal', 'aniversario', 'reveillon', 'lembrancinha'], suggestedKeywords: ['presente criativo', 'luminária presente', 'kit presente'] },
  { id: 'pet-cuidado-emocao', label: 'Pet, cuidado e emoção', terms: ['pet', 'gato', 'cachorro', 'comedouro', 'bebedouro pet'], suggestedKeywords: ['brinquedo pet interativo', 'removedor pelos pet'] },
  { id: 'autocuidado-pratico', label: 'Autocuidado prático', terms: ['beleza', 'skincare', 'massageador', 'body splash', 'cabelo'], suggestedKeywords: ['massageador elétrico', 'escova facial elétrica'] },
  { id: 'decoracao-afetiva', label: 'Decoração afetiva', terms: ['decoracao', 'casa hotel', 'luminaria', 'quadro', 'aconchego'], suggestedKeywords: ['luminária sensor', 'decoração parede sem furo'] },
  { id: 'volta-as-aulas', label: 'Volta às aulas', terms: ['material escolar', 'materialescolar', 'volta as aulas', 'mochila', 'estojo', 'caneta'], suggestedKeywords: ['estojo organizador', 'caneta várias cores', 'mochila escolar'] },
  { id: 'viagem-compacta', label: 'Viagem compacta', terms: ['viagem', 'mala', 'necessaire', 'organizador mala'], suggestedKeywords: ['organizador mala compressão', 'necessaire viagem'] },
  { id: 'preco-e-cupom', label: 'Preço e cupom', terms: ['cupom', 'oferta', 'promocao', 'desconto', 'preco'], suggestedKeywords: ['oferta shopee', 'cupom shopee'] },
];

const normalize = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function classifyTrendNeed(text: string): TrendNeed | undefined {
  const clean = normalize(text || '');
  let best: { need: TrendNeed; score: number } | undefined;
  for (const need of TREND_NEEDS) {
    const score = need.terms.reduce((sum, term) => sum + (clean.includes(normalize(term)) ? term.length : 0), 0);
    if (score && (!best || score > best.score)) best = { need, score };
  }
  return best?.need;
}

export function assessExpansionSignal(input: {
  platform: ExpansionPlatform;
  sourceStatus?: ExpansionSourceStatus;
  evidenceKind?: ExpansionEvidenceKind;
  demonstrated?: boolean;
  identificationEligible?: boolean;
  plays?: number;
  comments?: number;
  purchaseIntentRate?: number;
  negativeRate?: number;
  saturation?: 'baixa' | 'media' | 'alta' | string;
  velocityPlaysPerHour?: number;
  ageHours?: number;
}): ExpansionSignalAssessment {
  const status = input.sourceStatus ?? 'candidate';
  const evidenceKind = input.evidenceKind ?? 'demonstrated-product';
  const reasons: string[] = [];
  let tierCap: ValidatedTier = 'adjacent';

  if (status === 'paused') reasons.push('fonte pausada');
  else if (['google-trends', 'pinterest', 'tiktok-creative-center'].includes(input.platform) ||
      ['trend-need', 'search-demand', 'creative-format'].includes(evidenceKind)) {
    reasons.push('tendência/busca/formato agrupado por necessidade; nunca valida produto');
  } else if (input.platform === 'telegram-public' || ['dissemination', 'price-signal'].includes(evidenceKind)) {
    reasons.push('Telegram público é disseminação/preço; sempre adjacente comum');
  } else if (!input.demonstrated || !input.identificationEligible) {
    reasons.push('sem demonstração em uso ou sem identificação forte/confirmada');
  } else {
    const strong =
      (input.plays ?? 0) >= 100_000 ||
      ((input.velocityPlaysPerHour ?? 0) >= 4_000 && (input.ageHours ?? 999) <= 72) ||
      ((input.purchaseIntentRate ?? 0) >= 0.4 && (input.comments ?? 0) >= 100);
    tierCap = strong && status !== 'candidate' ? 'outlier' : 'recent';
    reasons.push(status === 'candidate'
      ? 'fonte candidata: teto recente fiel mesmo com performance forte'
      : 'fonte em probation/trusted com demonstração e fidelidade');
  }

  if (tierCap === 'outlier' && input.saturation === 'alta' && (input.velocityPlaysPerHour ?? 0) < 4_000) {
    tierCap = 'recent';
    reasons.push('saturação alta sem velocidade rebaixa outlier');
  }
  if ((input.negativeRate ?? 0) > 0.25 && tierCap !== 'adjacent') {
    tierCap = tierCap === 'outlier' ? 'recent' : 'adjacent';
    reasons.push('intenção negativa alta rebaixa camada');
  }
  return {
    platform: input.platform,
    sourceStatus: status,
    evidenceKind,
    tierCap,
    exploration: status === 'candidate' || status === 'probation' || tierCap === 'adjacent',
    reasons,
  };
}

export function expansionQuotaReason(
  offer: { expansionPlatform?: string; discoverySource?: string },
  window: { expansionPlatform?: string; discoverySource?: string }[],
  _today?: string,
): string | null {
  const platform = offer.expansionPlatform ?? offer.discoverySource;
  if (!platform || !isExpansionPlatform(platform)) return null;
  const platformOf = (item: { expansionPlatform?: string; discoverySource?: string }) =>
    item.expansionPlatform ?? item.discoverySource;
  const samePlatform = window.filter((item) => platformOf(item) === platform).length;
  if (samePlatform >= 1) return `cota expansão fase 5: ${platform} já tem 1 candidato/dia`;
  if (platform !== 'shopee-videos') {
    const total = window.filter((item) => {
      const p = platformOf(item);
      return p && p !== 'shopee-videos' && isExpansionPlatform(p);
    }).length;
    if (total >= 2) return 'cota expansão fase 5: máximo 2 candidatos/dia das fontes novas';
  }
  return null;
}
