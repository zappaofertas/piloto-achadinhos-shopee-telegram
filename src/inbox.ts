/**
 * Inbox automático de carona (auditoria 2026-12-23, §9.1/P0).
 *
 * Antes, cada produto validado exigia um workflow_dispatch manual com
 * um payload de ~35 campos — a carona dependia de alguém empurrar e
 * ficou em 2% dos posts. Agora a rotina de monitoramento (09:10)
 * GRAVA os candidatos em data/validated-inbox.json e o próprio ciclo
 * do robô consome o inbox: achou no concorrente, entra na fila no
 * mesmo ciclo, sem dispatch manual.
 *
 * Formato de cada entrada (campos espelham o payload validado):
 * {
 *   "id": "boneca-enfermeira-2026-12-23",
 *   "status": "pending",               // pending|queued|discarded
 *   "searchKeyword": "boneca enfermeira dedo",
 *   "terms": ["enfermeira dedo", "grumpypress"],
 *   "tier": "outlier",                 // camada declarada (o ciclo reclassifica)
 *   "plays": 677479, "comments": 6554,
 *   "profileMedianPlays": 234000,
 *   "form": true, "mechanism": true, "imageDescription": true,
 *   "curatedProfile": true,
 *   "publishedAt": "...", "snapshotAt": "...",
 *   "previousPlays": 0, "previousComments": 0, "previousSnapshotAt": "",
 *   "referenceProfile": "achadinhos_imperr",
 *   "referencePostUrl": "https://www.instagram.com/reel/...",
 *   "source": "reference-profile",     // ou shopee-videos/tiktok/...
 *   "videoDemonstrated": false, "videoSales": 0, "videoCreators": 0,
 *   "commentSamples": ["quero o link", "..."],
 *   "productKey": "boneca-enfermeira-dedo",
 *   "observationsJson": "",
 *   "referenceTitle": "...", "referenceCategory": "...",
 *   "referenceForm": "...", "referenceMechanism": "...",
 *   "referenceImageDescription": "...",
 *   "distinctiveFeatures": ["aperta a cabeca levanta o dedo"],
 *   "candidateEvidenceJson": "",
 *   "expansionSourceId": "", "expansionSourceStatus": "",
 *   "expansionNeed": "", "evidenceKind": ""
 * }
 * Entradas consumidas ganham status queued/discarded + motivo e
 * consumedAt. Correção 2026-12-30 (destrave dos validados): desfecho
 * REPETÍVEL — erro de busca, cota diária, teto de fila/mecanismo ou
 * cooldown — NÃO é rejeição do produto: a entrada PERMANECE 'pending'
 * com lastOutcome/lastAttemptAt/attempts e é tentada de novo nos
 * ciclos seguintes. O portão continua valendo a cada tentativa; só
 * não vira sentença permanente. Rejeição de mérito (piso, commodity,
 * classe, fidelidade, duplicidade) segue discarded definitivo.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { PilotConfig } from './config.js';

export interface ValidatedInboxEntry {
  id: string;
  status: 'pending' | 'queued' | 'discarded';
  searchKeyword: string;
  terms: string[];
  /** Grupos obrigatórios combinados (cada string = grupo, alternativas
   * com '|'): o título precisa casar com TODOS. Ver run.ts. */
  requiredTerms?: string[];
  /** Vendas mínimas exigidas DESTA entrada (>0 vence a dispensa da
   * camada outlier/recente em filterReason). */
  minSold?: number;
  tier?: string;
  plays?: number;
  comments?: number;
  profileMedianPlays?: number;
  form?: boolean;
  mechanism?: boolean;
  imageDescription?: boolean;
  curatedProfile?: boolean;
  publishedAt?: string;
  snapshotAt?: string;
  previousPlays?: number;
  previousComments?: number;
  previousSnapshotAt?: string;
  referenceProfile?: string;
  referencePostUrl?: string;
  source?: string;
  videoDemonstrated?: boolean;
  videoSales?: number;
  videoCreators?: number;
  commentSamples?: string[];
  productKey?: string;
  observationsJson?: string;
  referenceTitle?: string;
  referenceCategory?: string;
  referenceForm?: string;
  referenceMechanism?: string;
  referenceImageDescription?: string;
  distinctiveFeatures?: string[];
  candidateEvidenceJson?: string;
  expansionSourceId?: string;
  expansionSourceStatus?: string;
  expansionNeed?: string;
  evidenceKind?: string;
  /** ShôRadar (2026-12-23): medições JSON (objeto) de concorrência e de anúncio Meta. */
  competition?: Record<string, unknown>;
  metaAd?: Record<string, unknown>;
  consumedAt?: string;
  outcome?: string;
  /** Correção 2026-12-30: desfecho da última tentativa quando o
   * bloqueio foi repetível (erro de busca, cota, teto, cooldown) —
   * a entrada segue 'pending' para nova tentativa. */
  lastOutcome?: string;
  lastAttemptAt?: string;
  attempts?: number;
}

export function loadValidatedInbox(path: string): ValidatedInboxEntry[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e): e is ValidatedInboxEntry =>
      Boolean(e) && typeof e === 'object' &&
      typeof (e as ValidatedInboxEntry).id === 'string' &&
      typeof (e as ValidatedInboxEntry).searchKeyword === 'string');
  } catch {
    return [];
  }
}

export function saveValidatedInbox(path: string, entries: ValidatedInboxEntry[]): void {
  writeFileSync(path, JSON.stringify(entries, null, 2) + '\n', 'utf-8');
}

export function pendingInboxEntries(entries: ValidatedInboxEntry[]): ValidatedInboxEntry[] {
  return entries.filter((e) => (e.status ?? 'pending') === 'pending');
}

/** Converte uma entrada do inbox na config validada equivalente ao
 * payload de dispatch — o ciclo roda a MESMA classificação/filtros. */
export function inboxEntryToConfig(base: PilotConfig, e: ValidatedInboxEntry): PilotConfig {
  return {
    ...base,
    validatedProduct: true,
    validatedTerms: e.terms ?? [],
    validatedRequiredTerms: e.requiredTerms ?? [],
    validatedMinSold: e.minSold ?? 0,
    validatedTier: (['outlier', 'recent', 'adjacent'].includes(e.tier ?? '')
      ? e.tier : 'recent') as PilotConfig['validatedTier'],
    validatedPlays: e.plays ?? 0,
    validatedComments: e.comments ?? 0,
    validatedProfileMedianPlays: e.profileMedianPlays ?? 0,
    validatedFidelity: 'faithful',
    validatedForm: e.form ?? false,
    validatedMechanism: e.mechanism ?? false,
    validatedImageDescription: e.imageDescription ?? false,
    validatedCuratedProfile: e.curatedProfile ?? false,
    validatedPublishedAt: e.publishedAt ?? '',
    validatedSnapshotAt: e.snapshotAt ?? '',
    validatedPreviousPlays: e.previousPlays ?? 0,
    validatedPreviousComments: e.previousComments ?? 0,
    validatedPreviousSnapshotAt: e.previousSnapshotAt ?? '',
    referenceProfile: e.referenceProfile ?? '',
    referencePostUrl: e.referencePostUrl ?? '',
    validatedSource: (['reference-profile', 'shopee-videos', 'tiktok', 'telegram-public', 'google-trends', 'pinterest', 'tiktok-creative-center'].includes(e.source ?? '')
      ? e.source : 'reference-profile') as PilotConfig['validatedSource'],
    videoDemonstrated: e.videoDemonstrated ?? false,
    videoSales: e.videoSales ?? 0,
    videoCreators: e.videoCreators ?? 0,
    validatedCommentSamples: e.commentSamples ?? [],
    validatedObservationsJson: e.observationsJson ?? '',
    validatedProductKey: e.productKey ?? '',
    validatedEntryId: e.id,
    validatedReferenceTitle: e.referenceTitle ?? '',
    validatedReferenceCategory: e.referenceCategory ?? '',
    validatedReferenceForm: e.referenceForm ?? '',
    validatedReferenceMechanism: e.referenceMechanism ?? '',
    validatedReferenceImageDescription: e.referenceImageDescription ?? '',
    validatedDistinctiveFeatures: e.distinctiveFeatures ?? [],
    validatedCandidateEvidenceJson: e.candidateEvidenceJson ?? '',
    validatedExpansionSourceId: e.expansionSourceId ?? '',
    validatedExpansionSourceStatus: e.expansionSourceStatus ?? '',
    validatedExpansionNeed: e.expansionNeed ?? '',
    validatedEvidenceKind: e.evidenceKind ?? '',
    validatedCompetitionJson: e.competition ? JSON.stringify(e.competition) : '',
    validatedMetaAdJson: e.metaAd ? JSON.stringify(e.metaAd) : '',
  };
}
