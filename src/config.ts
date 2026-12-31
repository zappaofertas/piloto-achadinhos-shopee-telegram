/**
 * Configuração do piloto — TUDO via variáveis de ambiente, com defaults seguros.
 *
 * Regras duras:
 * - Nenhum token, tag de afiliado, senha ou segredo hardcoded aqui.
 * - A tag de afiliado é SÓ a do Fábio: não existe tag padrão/fallback.
 *   Sem a tag configurada, nenhum link de afiliado é gerado.
 * - Defaults seguros: DRY_RUN=true e POSTING_ENABLED=false — o piloto
 *   nasce em dry-run e só posta quando o Fábio autorizar explicitamente.
 */
import { readFileSync } from 'node:fs';
import type { DiscoverySource, ValidatedTier } from './types.js';

export interface PilotConfig {
  shopeeAppId: string;
  shopeeAppSecret: string;
  telegramBotToken: string;
  telegramChatId: string;
  /** 'true' (default) = apenas loga o que seria postado. */
  dryRun: boolean;
  /** 'true' = postagem real permitida (ainda exige dryRun=false + token). */
  postingEnabled: boolean;
  dashboardUser: string;
  dashboardPassword: string;
  timezone: string;
  /** Janela de postagem (hora local, America/Sao_Paulo). */
  windowStartHour: number;
  windowEndHour: number;
  /** Teto de posts por dia. */
  maxPostsPerDay: number;
  /** Dedup: dias sem repostar o mesmo itemId. */
  dedupDays: number;
  /** Filtros de qualidade. */
  minDiscountPct: number;
  minPrice: number;
  maxPrice: number;
  minRating: number;
  minSold: number;
  /** Score mínimo (0–100) para entrar na fila. */
  minScore: number;
  /** Páginas de 50 ofertas buscadas por ciclo na Shopee (default 1). */
  shopeeSearchPages: number;
  /** Intervalo entre posts, em minutos (sorteado a cada post). */
  minIntervalMinutes: number;
  maxIntervalMinutes: number;
  /** Falhas consecutivas que pausam o piloto. */
  maxConsecutiveFailures: number;
  /** Repost por queda de preço: queda mínima (%) e dias desde o último post. */
  repostMinDropPct: number;
  repostMinDays: number;
  /** Retenção do histórico de preços, em dias. */
  priceHistoryRetentionDays: number;
  /** Endpoint GraphQL da Shopee Open API (afiliados, Brasil). */
  shopeeGraphqlUrl: string;
  /** IDs numéricos dos admins do bot (TELEGRAM_ADMIN_IDS, vírgula). */
  telegramAdminIds: string[];
  /** Carona em produto validado por perfil grande neste ciclo manual. */
  validatedProduct: boolean;
  /** Termos de fidelidade do título (vírgula) para a carona validada. */
  validatedTerms: string[];
  /** Grupos de termos OBRIGATÓRIOS combinados (Fábio, 2026-12-24):
   * cada grupo é uma string com alternativas separadas por '|'
   * (ex.: "caneca" e "aquecedor|base") e o título precisa casar com
   * TODOS os grupos — não basta um termo solto. Caso real: a base de
   * silicone sozinha (R$ 22,99, 3 vendas) passou por "aquecedor de
   * caneca" e postou no lugar do kit caneca+base fiel. */
  validatedRequiredTerms: string[];
  /** Vendas mínimas EXIGIDAS deste validado específico (0 = sem piso
   * próprio, vale a regra geral da camada). Com piso > 0, nem a
   * camada outlier/recente dispensa: anúncio fiel fraco não posta. */
  validatedMinSold: number;
  validatedTier: ValidatedTier;
  validatedPlays: number;
  validatedFidelity: 'faithful' | 'adjacent';
  validatedComments: number;
  validatedProfileMedianPlays: number;
  validatedForm: boolean;
  validatedMechanism: boolean;
  validatedImageDescription: boolean;
  /** Perfil grande monitorado, curadoria apurada: sinal prévio (abre a
   * porta, teto recente fiel). Performance decide a camada final. */
  validatedCuratedProfile: boolean;
  /** Recência/impulso da referência: publicação e snapshots (ISO). */
  validatedPublishedAt: string;
  validatedSnapshotAt: string;
  validatedPreviousPlays: number;
  validatedPreviousComments: number;
  validatedPreviousSnapshotAt: string;
  referenceProfile: string;
  referencePostUrl: string;
  validatedSource: DiscoverySource;
  videoDemonstrated: boolean;
  videoSales: number;
  videoCreators: number;
  validatedCommentSamples: string[];
  validatedObservationsJson: string;
  /** ShôRadar (2026-12-23): medições JSON de concorrência/saturação e de anúncio Meta. */
  validatedCompetitionJson: string;
  validatedMetaAdJson: string;
  validatedProductKey: string;
  /** Id da entrada do inbox que originou o validado ('' fora do inbox):
   * amarra exceções por entrada (ex.: piso de preço do LED de tubo). */
  validatedEntryId: string;
  /** Radar fase 2: evidência do produto de referência e candidatos. */
  validatedReferenceTitle: string;
  validatedReferenceCategory: string;
  validatedReferenceForm: string;
  validatedReferenceMechanism: string;
  validatedReferenceImageDescription: string;
  validatedDistinctiveFeatures: string[];
  validatedCandidateEvidenceJson: string;
  /** Radar fase 5: fonte candidata, status, necessidade e tipo de evidência. */
  validatedExpansionSourceId: string;
  validatedExpansionSourceStatus: string;
  validatedExpansionNeed: string;
  validatedEvidenceKind: string;
}

/** "123, 456" -> ["123", "456"]. Lista vazia quando não configurada. */
export function parseAdminIds(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter((s) => s !== '');
}

function env(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw.trim().toLowerCase() === 'true';
}

type Payload = Record<string, unknown>;

function parseValidatedPayload(raw: string | undefined): Payload {
  if (!raw?.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Payload
      : {};
  } catch {
    return {};
  }
}

function payloadValue(payload: Payload, ...keys: string[]): unknown {
  for (const key of keys) {
    if (payload[key] !== undefined && payload[key] !== '') return payload[key];
  }
  return undefined;
}

function payloadString(payload: Payload, ...keys: string[]): string {
  const value = payloadValue(payload, ...keys);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function payloadBool(payload: Payload, ...keys: string[]): boolean | undefined {
  const value = payloadValue(payload, ...keys);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string' && value.trim() !== '') {
    return value.trim().toLowerCase() === 'true';
  }
  return undefined;
}

function payloadInt(payload: Payload, ...keys: string[]): number | undefined {
  const value = payloadValue(payload, ...keys);
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : undefined;
}

function payloadList(payload: Payload, separator: string, ...keys: string[]): string[] {
  const value = payloadValue(payload, ...keys);
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(separator).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

/** Grupos de termos obrigatórios: array de strings (cada item é um
 * grupo, alternativas dentro dele separadas por '|') ou uma string
 * única com grupos separados por ';'. */
function payloadGroups(payload: Payload, ...keys: string[]): string[] {
  const value = payloadValue(payload, ...keys);
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(';').map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

function payloadJson(payload: Payload, ...keys: string[]): string {
  const value = payloadValue(payload, ...keys);
  if (typeof value === 'string') return value;
  if (value !== undefined) return JSON.stringify(value);
  return '';
}

export function loadConfig(envObj: Record<string, string | undefined> = process.env): PilotConfig {
  const get = (name: string, fallback = ''): string => {
    const v = envObj[name];
    return v === undefined || v === '' ? fallback : v;
  };
  const getInt = (name: string, fallback: number): number => {
    const raw = envObj[name];
    if (raw === undefined || raw === '') return fallback;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? n : fallback;
  };
  const getBool = (name: string, fallback: boolean): boolean => {
    const raw = envObj[name];
    if (raw === undefined || raw === '') return fallback;
    return raw.trim().toLowerCase() === 'true';
  };

  // GitHub limita workflow_dispatch a 25 inputs. As fases 1–3 do Radar
  // viajam agrupadas em VALIDATED_PAYLOAD_JSON; envs individuais antigas
  // continuam aceitas e têm precedência quando presentes.
  const payload = parseValidatedPayload(envObj['VALIDATED_PAYLOAD_JSON']);
  const referenceRaw = payloadValue(payload, 'reference', 'validatedReference', 'validated_reference');
  const reference: Payload = referenceRaw && typeof referenceRaw === 'object' && !Array.isArray(referenceRaw)
    ? referenceRaw as Payload
    : {};
  const pString = (...keys: string[]) => payloadString(payload, ...keys);
  const pBool = (fallback: boolean, ...keys: string[]) => payloadBool(payload, ...keys) ?? fallback;
  const pInt = (fallback: number, ...keys: string[]) => payloadInt(payload, ...keys) ?? fallback;
  const timestamps = pString('timestamps', 'validatedTimestamps', 'validated_timestamps');

  return {
    shopeeAppId: get('SHOPEE_APP_ID'),
    shopeeAppSecret: get('SHOPEE_APP_SECRET'),
    telegramBotToken: get('TELEGRAM_BOT_TOKEN'),
    telegramChatId: get('TELEGRAM_CHAT_ID'),
    dryRun: getBool('DRY_RUN', true),
    postingEnabled: getBool('POSTING_ENABLED', false),
    dashboardUser: get('DASHBOARD_USER', 'admin'),
    dashboardPassword: get('DASHBOARD_PASSWORD'),
    timezone: get('TIMEZONE', 'America/Sao_Paulo'),
    windowStartHour: getInt('WINDOW_START_HOUR', 7),
    windowEndHour: getInt('WINDOW_END_HOUR', 22),
    maxPostsPerDay: getInt('MAX_POSTS_PER_DAY', 20),
    // Janela de dedup: 30 dias desde 2026-12-31 (regra 29 do
    // AGENTS.md) — a janela de 7 dias deixou o robô repetir em
    // 31/12 os produtos de 24/12 (msgs 264/265/266, apagadas).
    dedupDays: getInt('DEDUP_DAYS', 30),
    // Piso de desconto 10% — ordem expressa do Fábio em 2026-12-24 13:31
    // ("pode descer a régua"), supersede o piso original de 20%.
    minDiscountPct: getInt('MIN_DISCOUNT_PCT', 10),
    minPrice: getInt('MIN_PRICE_BRL', 15),
    // Teto de preço R$ 1.000 — ordem expressa do Fábio em 2026-12-24
    // 14:39, supersede o teto original de R$ 500.
    maxPrice: getInt('MAX_PRICE_BRL', 1000),
    minRating: Number(envObj['MIN_RATING'] ?? '4.6'),
    minSold: getInt('MIN_SOLD', 100),
    minScore: getInt('MIN_SCORE', 60),
    shopeeSearchPages: getInt('SHOPEE_SEARCH_PAGES', 1),
    minIntervalMinutes: getInt('MIN_INTERVAL_MINUTES', 25),
    maxIntervalMinutes: getInt('MAX_INTERVAL_MINUTES', 45),
    maxConsecutiveFailures: getInt('MAX_CONSECUTIVE_FAILURES', 3),
    repostMinDropPct: Number(envObj['REPOST_MIN_DROP_PCT'] ?? '5'),
    repostMinDays: getInt('REPOST_MIN_DAYS', 3),
    priceHistoryRetentionDays: getInt('PRICE_HISTORY_RETENTION_DAYS', 90),
    shopeeGraphqlUrl: get(
      'SHOPEE_GRAPHQL_URL',
      'https://open-api.affiliate.shopee.com.br/graphql',
    ),
    telegramAdminIds: parseAdminIds(get('TELEGRAM_ADMIN_IDS')),
    validatedProduct: envObj['VALIDATED_PRODUCT']
      ? getBool('VALIDATED_PRODUCT', false)
      : pBool(false, 'validatedProduct', 'validated_product', 'product'),
    validatedTerms: get('VALIDATED_TERMS')
      ? parseAdminIds(get('VALIDATED_TERMS'))
      : payloadList(payload, ',', 'terms', 'validatedTerms', 'validated_terms'),
    validatedRequiredTerms: get('VALIDATED_REQUIRED_TERMS')
      ? get('VALIDATED_REQUIRED_TERMS').split(';').map((s) => s.trim()).filter(Boolean)
      : payloadGroups(payload, 'requiredTerms', 'validatedRequiredTerms', 'validated_required_terms'),
    validatedMinSold: envObj['VALIDATED_MIN_SOLD']
      ? getInt('VALIDATED_MIN_SOLD', 0)
      : pInt(0, 'minSold', 'validatedMinSold', 'validated_min_sold'),
    validatedTier: (['outlier','recent','adjacent'].includes(get('VALIDATED_TIER') || pString('tier', 'validatedTier', 'validated_tier'))
      ? (get('VALIDATED_TIER') || pString('tier', 'validatedTier', 'validated_tier'))
      : 'recent') as ValidatedTier,
    validatedPlays: envObj['VALIDATED_PLAYS'] ? getInt('VALIDATED_PLAYS', 0) : pInt(0, 'plays', 'validatedPlays', 'validated_plays'),
    validatedFidelity: (get('VALIDATED_FIDELITY') || pString('fidelity', 'validatedFidelity', 'validated_fidelity')) === 'adjacent' ? 'adjacent' : 'faithful',
    validatedComments: envObj['VALIDATED_COMMENTS'] ? getInt('VALIDATED_COMMENTS', 0) : pInt(0, 'comments', 'validatedComments', 'validated_comments'),
    validatedProfileMedianPlays: envObj['VALIDATED_PROFILE_MEDIAN_PLAYS']
      ? getInt('VALIDATED_PROFILE_MEDIAN_PLAYS', 0)
      : pInt(0, 'profileMedianPlays', 'validatedProfileMedianPlays', 'validated_profile_median_plays'),
    validatedForm: envObj['VALIDATED_FORM'] ? getBool('VALIDATED_FORM', false) : pBool(false, 'form', 'validatedForm', 'validated_form'),
    validatedMechanism: envObj['VALIDATED_MECHANISM'] ? getBool('VALIDATED_MECHANISM', false) : pBool(false, 'mechanism', 'validatedMechanism', 'validated_mechanism'),
    validatedImageDescription: envObj['VALIDATED_IMAGE_DESCRIPTION']
      ? getBool('VALIDATED_IMAGE_DESCRIPTION', false)
      : pBool(false, 'imageDescription', 'validatedImageDescription', 'validated_image_description'),
    validatedCuratedProfile: envObj['VALIDATED_CURATED_PROFILE']
      ? getBool('VALIDATED_CURATED_PROFILE', false)
      : pBool(false, 'curatedProfile', 'validatedCuratedProfile', 'validated_curated_profile'),
    validatedPublishedAt: get('VALIDATED_PUBLISHED_AT')
      || pString('publishedAt', 'validatedPublishedAt', 'validated_published_at')
      || (get('VALIDATED_TIMESTAMPS') || timestamps).split(';')[0]
      || '',
    validatedSnapshotAt: get('VALIDATED_SNAPSHOT_AT')
      || pString('snapshotAt', 'validatedSnapshotAt', 'validated_snapshot_at')
      || (get('VALIDATED_TIMESTAMPS') || timestamps).split(';')[1]
      || '',
    validatedPreviousPlays: envObj['VALIDATED_PREVIOUS_PLAYS']
      ? getInt('VALIDATED_PREVIOUS_PLAYS', 0)
      : pInt(0, 'previousPlays', 'validatedPreviousPlays', 'validated_previous_plays'),
    validatedPreviousComments: envObj['VALIDATED_PREVIOUS_COMMENTS']
      ? getInt('VALIDATED_PREVIOUS_COMMENTS', 0)
      : pInt(0, 'previousComments', 'validatedPreviousComments', 'validated_previous_comments'),
    validatedPreviousSnapshotAt: get('VALIDATED_PREVIOUS_SNAPSHOT_AT')
      || pString('previousSnapshotAt', 'validatedPreviousSnapshotAt', 'validated_previous_snapshot_at'),
    referenceProfile: get('REFERENCE_PROFILE') || pString('referenceProfile', 'reference_profile', 'profile'),
    referencePostUrl: get('REFERENCE_POST_URL') || pString('referencePostUrl', 'reference_post_url', 'postUrl', 'post_url'),
    validatedSource: (['reference-profile','shopee-videos','tiktok','telegram-public','google-trends','pinterest','tiktok-creative-center'].includes(get('VALIDATED_SOURCE') || pString('source', 'validatedSource', 'validated_source'))
      ? (get('VALIDATED_SOURCE') || pString('source', 'validatedSource', 'validated_source'))
      : 'reference-profile') as DiscoverySource,
    videoDemonstrated: envObj['VIDEO_DEMONSTRATED']
      ? getBool('VIDEO_DEMONSTRATED', false)
      : pBool(false, 'videoDemonstrated', 'video_demonstrated'),
    videoSales: envObj['VIDEO_SALES'] ? getInt('VIDEO_SALES', 0) : pInt(0, 'videoSales', 'video_sales'),
    videoCreators: envObj['VIDEO_CREATORS'] ? getInt('VIDEO_CREATORS', 0) : pInt(0, 'videoCreators', 'video_creators'),
    validatedCommentSamples: get('VALIDATED_COMMENT_SAMPLES')
      ? get('VALIDATED_COMMENT_SAMPLES').split('|').map(x=>x.trim()).filter(Boolean)
      : payloadList(payload, '|', 'commentSamples', 'validatedCommentSamples', 'validated_comment_samples'),
    validatedObservationsJson: get('VALIDATED_OBSERVATIONS_JSON')
      || payloadJson(payload, 'observations', 'observationsJson', 'validatedObservations', 'validatedObservationsJson', 'validated_observations_json'),
    validatedCompetitionJson: get('VALIDATED_COMPETITION_JSON')
      || payloadJson(payload, 'competition', 'competitionJson', 'validatedCompetition', 'validatedCompetitionJson', 'validated_competition_json'),
    validatedMetaAdJson: get('VALIDATED_META_AD_JSON')
      || payloadJson(payload, 'metaAd', 'metaAdJson', 'validatedMetaAd', 'validatedMetaAdJson', 'validated_meta_ad_json'),
    validatedProductKey: get('VALIDATED_PRODUCT_KEY') || pString('productKey', 'validatedProductKey', 'validated_product_key'),
    validatedEntryId: get('VALIDATED_ENTRY_ID') || pString('entryId', 'validatedEntryId', 'validated_entry_id'),
    validatedReferenceTitle: get('VALIDATED_REFERENCE_TITLE')
      || pString('referenceTitle', 'validatedReferenceTitle', 'validated_reference_title')
      || payloadString(reference, 'title'),
    validatedReferenceCategory: get('VALIDATED_REFERENCE_CATEGORY')
      || pString('referenceCategory', 'validatedReferenceCategory', 'validated_reference_category')
      || payloadString(reference, 'category'),
    validatedReferenceForm: get('VALIDATED_REFERENCE_FORM')
      || pString('referenceForm', 'validatedReferenceForm', 'validated_reference_form')
      || payloadString(reference, 'form'),
    validatedReferenceMechanism: get('VALIDATED_REFERENCE_MECHANISM')
      || pString('referenceMechanism', 'validatedReferenceMechanism', 'validated_reference_mechanism')
      || payloadString(reference, 'mechanism'),
    validatedReferenceImageDescription: get('VALIDATED_REFERENCE_IMAGE_DESCRIPTION')
      || pString('referenceImageDescription', 'validatedReferenceImageDescription', 'validated_reference_image_description')
      || payloadString(reference, 'imageDescription', 'image_description'),
    validatedDistinctiveFeatures: get('VALIDATED_DISTINCTIVE_FEATURES')
      ? get('VALIDATED_DISTINCTIVE_FEATURES').split('|').map(x=>x.trim()).filter(Boolean)
      : payloadList(payload, '|', 'distinctiveFeatures', 'validatedDistinctiveFeatures', 'validated_distinctive_features'),
    validatedCandidateEvidenceJson: get('VALIDATED_CANDIDATE_EVIDENCE_JSON')
      || payloadJson(payload, 'candidateEvidence', 'candidateEvidenceJson', 'validatedCandidateEvidence', 'validatedCandidateEvidenceJson', 'validated_candidate_evidence_json'),
    validatedExpansionSourceId: get('VALIDATED_EXPANSION_SOURCE_ID')
      || pString('expansionSourceId', 'sourceId', 'validatedExpansionSourceId', 'validated_expansion_source_id'),
    validatedExpansionSourceStatus: get('VALIDATED_EXPANSION_SOURCE_STATUS')
      || pString('expansionSourceStatus', 'sourceStatus', 'validatedExpansionSourceStatus', 'validated_expansion_source_status'),
    validatedExpansionNeed: get('VALIDATED_EXPANSION_NEED')
      || pString('expansionNeed', 'need', 'trendNeed', 'validatedExpansionNeed', 'validated_expansion_need'),
    validatedEvidenceKind: get('VALIDATED_EVIDENCE_KIND')
      || pString('evidenceKind', 'validatedEvidenceKind', 'validated_evidence_kind'),
  };
}

/** Config carregada do ambiente do processo (uso normal). */
export const config: PilotConfig = loadConfig();

/** O piloto pode postar de verdade? Só se as 3 condições forem verdadeiras. */
export function canPostReally(cfg: PilotConfig): boolean {
  return cfg.postingEnabled && !cfg.dryRun && cfg.telegramBotToken !== '';
}

/** Há credenciais da Shopee para usar a Open API? */
export function hasShopeeCredentials(cfg: PilotConfig): boolean {
  return cfg.shopeeAppId !== '' && cfg.shopeeAppSecret !== '';
}

/** Lê data/keywords.json (lista de keywords do rodízio). */
export function loadKeywords(keywordsPath: string): string[] {
  try {
    const raw = readFileSync(keywordsPath, 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((k): k is string => typeof k === 'string' && k.trim() !== '');
  } catch {
    return [];
  }
}

// Re-exportados para quem importa só de config.ts (compatibilidade).
export { env, envInt, envBool };
