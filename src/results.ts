/**
 * Radar Shopee — fase 4 (resultado real).
 *
 * Importa somente dado oficial: conversionReport/validatedReport da
 * Affiliate Open API e CSV oficial de vendas/cliques exportado do Portal
 * do Afiliado. A API não expõe feed de cliques; clique sem CSV continua
 * ausente, nunca estimado.
 *
 * Privacidade/idempotência: IDs de conversão/pedido/clique são gravados
 * só como hash SHA-256. Reimportar o mesmo período atualiza status
 * (PENDING -> COMPLETED/CANCELLED) sem duplicar agregado. Agregados são
 * recalculados dos registros normalizados, não incrementados às cegas.
 *
 * Atribuição honesta:
 * - direct-item: itemId comprado/clicado casa com post anterior da Zappa;
 * - subid-chain: utmContent/Sub ID explícito traz canal/mecanismo — e a
 *   fonte, quando a cadeia a carrega ou o registro a resolve;
 * - aggregate-only: sem item nem Sub ID utilizável; entra no total, mas
 *   NÃO calibra mecanismo/fonte/categoria como se fosse atribuição.
 *
 * Cadeias reconhecidas (chainFromSubIds): a ÚNICA atual
 * `fabio|canal|produto|cliquepremiado` (migração 2026-12-31 — sem
 * elemento fonte; produto→fonte resolve pelo snapshot de `posted`,
 * ver sourceByProductSlug) e a LEGADA `zappa|canal|mecanismo|fonte`
 * (posts até 2026-12-31), que continua sendo lida para sempre —
 * nenhum dado já coletado se perde na migração.
 * Compra indireta (item diferente do post) só credita fonte/canal quando
 * o Sub ID explícito prova a cadeia; mecanismo do item comprado é do
 * produto real, não do produto anunciado.
 */
import { createHash } from 'node:crypto';
import { broadCategoryOf, mechanismOf } from './dedup.js';
import { slugChainPart } from './chain.js';
import type {
  ClickResultRecord, ConversionResultRecord, MechanismResult, PilotState,
  PostedRecord, ResultAggregate, ResultImportRecord,
} from './types.js';

export type ResultSourceKind = 'shopee-api-conversion' | 'shopee-api-validated' | 'shopee-csv-sales' | 'shopee-csv-clicks' | 'shopee-csv-commission' | 'manual';
export type OrderStatus = 'UNPAID' | 'PENDING' | 'COMPLETED' | 'CANCELLED' | 'UNKNOWN';

export interface RawConversionItem {
  itemId?: string; itemName?: string; shopId?: string; shopName?: string;
  itemPrice?: number; qty?: number; itemTotalCommission?: number;
  refundAmount?: number; attributionType?: string;
}
export interface RawConversion {
  conversionId?: string; purchaseTime?: string | number; clickTime?: string | number;
  totalCommission?: number; estimatedTotalCommission?: number; grossCommission?: number;
  netCommission?: number; sellerCommission?: number; shopeeCommissionCapped?: number;
  cappedCommission?: number; totalBrandCommission?: number;
  utmContent?: string; subIds?: string[]; device?: string; buyerType?: string;
  /** Canal que a Shopee declara no Relatório de Comissão (ex.: Shopeevideo-Shopee). Descritivo: não prova cadeia Zappa. */
  channel?: string;
  /** Tipo de Conteúdo do Relatório de Comissão (quando preenchido). */
  contentType?: string;
  validationId?: string;
  orders?: { orderId?: string; orderStatus?: string; items?: RawConversionItem[] }[];
}
export interface RawClick {
  clickId?: string; clickTime?: string | number; itemId?: string; itemName?: string;
  shopId?: string; shopName?: string; utmContent?: string; subIds?: string[];
  channel?: string; clicks?: number;
}
export interface ImportSummary {
  source: ResultSourceKind; rows: number; inserted: number; updated: number;
  skipped: number; direct: number; subidChain: number; aggregateOnly: number;
  periodStart?: string; periodEnd?: string; checksum: string;
}

const DAY = 86400000;
export const RESULT_ATTRIBUTION_WINDOW_DAYS = 7;
export const RESULT_MIN_SAMPLES = {
  mechanism: { posts: 3, clicks: 30, orders: 3 },
  category: { posts: 5, clicks: 50, orders: 5 },
  source: { posts: 3, clicks: 30, orders: 3 },
  channel: { posts: 5, clicks: 50, orders: 5 },
} as const;

export function hashResultId(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const finite = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v.replace(/\./g, '').replace(',', '.')) : Number(v);
  return Number.isFinite(n) ? n : undefined;
};
export function parseResultNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== 'string') return undefined;
  let s = raw.trim().replace(/R\$\s*/gi, '').replace(/%/g, '').replace(/\s/g, '');
  if (!s) return undefined;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  s = s.replace(/[()]/g, '').replace(/^-/, '');
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : undefined;
}
export function parseResultTime(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'number' || /^\d{10,13}$/.test(String(raw).trim())) {
    const n = Number(raw);
    const ms = n > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  const s = String(raw).trim();
  const br = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (br) {
    // Portal BR exporta horário local; grava com offset -03:00 explícito.
    const iso = `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}T${(br[4] ?? '00').padStart(2, '0')}:${br[5] ?? '00'}:${br[6] ?? '00'}-03:00`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  // 'YYYY-MM-DD HH:mm:ss' sem fuso é o formato dos relatórios do portal
  // (cliques e comissão): também é horário local de São Paulo. Sem esta
  // regra, o parse caía no fuso da máquina e o mesmo pedido ganhava
  // instantes diferentes conforme o ambiente (API grava em UTC).
  const naive = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (naive) {
    const iso = `${naive[1]}-${naive[2]}-${naive[3]}T${naive[4]}:${naive[5]}:${naive[6] ?? '00'}-03:00`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  const d = new Date(s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
export function normalizeOrderStatus(raw: unknown): OrderStatus {
  const s = String(raw ?? '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (['COMPLETED', 'CONCLUIDO', 'CONCLUIDA', 'DELIVERED', 'ENTREGUE', 'APPROVED', 'APROVADO'].includes(s)) return 'COMPLETED';
  if (['CANCELLED', 'CANCELED', 'CANCELADO', 'CANCELADA', 'REFUNDED', 'REEMBOLSADO', 'DEVOLVIDO'].includes(s)) return 'CANCELLED';
  if (['UNPAID', 'NAO PAGO', 'NAO-PAGO', 'AWAITING PAYMENT'].includes(s)) return 'UNPAID';
  if (['PENDING', 'PENDENTE', 'PAID', 'PAGO', 'SHIPPED', 'ENVIADO'].includes(s)) return 'PENDING';
  return 'UNKNOWN';
}
export function parseSubIds(raw: unknown): string[] {
  // O Portal do Afiliado marca "sem Sub ID" com '----' (ou campo vazio):
  // token só de traços não é Sub ID — tratar como ausente (aggregate-only).
  const usable = (x: string) => Boolean(x) && !/^-+$/.test(x);
  if (Array.isArray(raw)) return raw.map(String).map((s) => s.trim()).filter(usable).slice(0, 5);
  if (typeof raw !== 'string') return [];
  const s = raw.trim();
  if (!s) return [];
  try {
    const parsed = JSON.parse(s) as unknown;
    if (Array.isArray(parsed)) return parseSubIds(parsed);
  } catch { /* formato comum é texto separado */ }
  return s.split(/[|,;/]+/).map((x) => x.trim()).filter(usable).slice(0, 5);
}
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/^@/, '').replace(/[^a-z0-9_]+/g, '-').replace(/^-|-$/g, '');

interface Chain { channel?: string; mechanism?: string; source?: string; itemId?: string; postedAt?: string; posted?: PostedRecord }
function chainFromSubIds(subIds: string[]): Chain {
  const tokens = subIds.map(slug).filter(Boolean);
  const channels = ['telegram', 'whatsapp', 'instagram', 'reel', 'reels', 'vitrine', 'linkbio', 'facebook', 'tiktok', 'youtube', 'shopee-videos'];
  const channel = tokens.find((t) => channels.includes(t));
  let mechanism: string | undefined;
  let source: string | undefined;
  if (tokens[0] === 'fabio') {
    // Cadeia ÚNICA (migração 2026-12-31): fabio|canal|produto|cliquepremiado.
    // O 3º elemento é o PRODUTO (slug [a-z0-9] do mecanismo/produto) e
    // entra como `mechanism` da leitura — mesma chave que a cadeia
    // legada gravava. Fonte NÃO vem na cadeia: resolve pelo registro
    // produto→fonte (sourceByProductSlug). O marcador 'cliquepremiado'
    // é ignorado.
    mechanism = tokens[2];
  } else if (tokens[0] === 'zappa') {
    // Cadeia LEGADA (até 2026-12-31): zappa|canal|mecanismo|fonte.
    mechanism = tokens[2];
    source = tokens[3];
  } else if (tokens.length >= 3 && channel) {
    // Formato antigo: telegram|keyword. Keyword antiga não vira
    // mecanismo inventado; marcadores das cadeias conhecidas nunca
    // vazam para mecanismo/fonte.
    const rest = tokens.filter(
      (t) => t !== channel && t !== 'zappa' && t !== 'fabio' && t !== 'cliquepremiado',
    );
    mechanism = rest[0];
    source = rest[1];
  }
  return { ...(channel ? { channel } : {}), ...(mechanism ? { mechanism } : {}), ...(source ? { source } : {}) };
}

/**
 * Mapeamento produto→fonte FORA da cadeia (migração 2026-12-31): a
 * cadeia única não carrega a fonte, mas ela continua registrada no
 * snapshot de cada post em `state.posted` (referenceProfile /
 * discoverySource / discoveryLane) e no validated-inbox. A leitura
 * resolve a fonte de um registro 'subid-chain' da cadeia nova pelo
 * slug do produto — SÓ quando todos os posts daquele produto
 * concordam numa única fonte. Ambíguo ou ausente = sem fonte
 * (undefined): a leitura nunca inventa atribuição de fonte.
 */
export function sourceByProductSlug(state: PilotState): Map<string, string> {
  const byProduct = new Map<string, Set<string>>();
  for (const posted of Object.values(state.posted)) {
    const source = posted.referenceProfile
      ? slug(posted.referenceProfile)
      : posted.discoverySource ?? posted.discoveryLane;
    if (!source) continue;
    const key = slugChainPart(posted.mechanism ?? mechanismOf(posted));
    if (!key) continue;
    let set = byProduct.get(key);
    if (!set) {
      set = new Set<string>();
      byProduct.set(key, set);
    }
    set.add(source);
  }
  const resolved = new Map<string, string>();
  for (const [key, sources] of byProduct) {
    if (sources.size === 1) resolved.set(key, [...sources][0]);
  }
  return resolved;
}
function postedChain(state: PilotState, itemId: string | undefined, atIso: string | undefined): Chain | null {
  if (!itemId) return null;
  const posted = state.posted[itemId];
  if (!posted) return null;
  const at = atIso ? Date.parse(atIso) : NaN;
  const postedAt = Date.parse(posted.postedAt);
  if (Number.isFinite(at) && Number.isFinite(postedAt)) {
    if (at < postedAt - DAY) return null;
    if (at - postedAt > RESULT_ATTRIBUTION_WINDOW_DAYS * DAY) return null;
  }
  return {
    itemId, postedAt: posted.postedAt, posted,
    mechanism: posted.mechanism ?? mechanismOf(posted),
    source: posted.referenceProfile ? slug(posted.referenceProfile) : posted.discoverySource ?? posted.discoveryLane ?? 'core',
    channel: 'telegram',
  };
}

function ensureResultState(state: PilotState): void {
  state.conversionResults ??= {};
  state.clickResults ??= {};
  state.resultImports ??= {};
  state.resultAggregates ??= { mechanism: {}, category: {}, source: {}, channel: {}, product: {}, listing: {} };
  state.mechanismResults ??= {};
}

export function importConversions(
  state: PilotState,
  conversions: RawConversion[],
  source: ResultSourceKind,
  importedAt = new Date().toISOString(),
): ImportSummary {
  ensureResultState(state);
  let rows = 0, inserted = 0, updated = 0, skipped = 0, direct = 0, subidChain = 0, aggregateOnly = 0;
  const times: string[] = [];
  // Produto→fonte do registro (cadeia única não carrega fonte).
  const productSources = sourceByProductSlug(state);
  // Deduplicação por ID do pedido + ID do item: o mesmo pedido chega pela
  // API (conversionReport) e pelo Relatório de Comissão (CSV do portal)
  // com chaves primárias diferentes; o par (pedido, item) é a identidade.
  const orderItemIndex = new Map<string, string>();
  for (const [existingKey, rec] of Object.entries(state.conversionResults!)) {
    if (rec.orderHash && rec.itemId) orderItemIndex.set(`${rec.orderHash}|${rec.itemId}`, existingKey);
  }
  for (const conv of conversions) {
    const purchaseAt = parseResultTime(conv.purchaseTime);
    const clickAt = parseResultTime(conv.clickTime);
    if (purchaseAt) times.push(purchaseAt);
    const subIds = parseSubIds(conv.subIds ?? conv.utmContent);
    const subChain = chainFromSubIds(subIds);
    const orders = conv.orders?.length ? conv.orders : [{ orderId: undefined, orderStatus: undefined, items: [{}] }];
    for (const order of orders) {
      const items = order.items?.length ? order.items : [{}];
      for (const item of items) {
        rows++;
        const itemId = item.itemId ? String(item.itemId) : undefined;
        const rawKey = [conv.conversionId ?? '', order.orderId ?? '', itemId ?? '', purchaseAt ?? '', item.itemName ?? ''].join('|');
        if (!conv.conversionId && !order.orderId && !itemId) { skipped++; continue; }
        const key = hashResultId(rawKey);
        const dedupKey = order.orderId && itemId ? `${hashResultId(String(order.orderId))}|${itemId}` : undefined;
        const recordKey = (dedupKey ? orderItemIndex.get(dedupKey) : undefined) ?? key;
        const directChain = postedChain(state, itemId, clickAt ?? purchaseAt);
        const attribution = directChain ? 'direct-item' as const
          : (subChain.channel || subChain.mechanism || subChain.source) ? 'subid-chain' as const
          : 'aggregate-only' as const;
        if (attribution === 'direct-item') direct++;
        else if (attribution === 'subid-chain') subidChain++;
        else aggregateOnly++;
        const mechanism = directChain?.mechanism ?? subChain.mechanism ??
          (item.itemName ? mechanismOf({ title: item.itemName, category: '', keyword: '' }) : undefined);
        const category = directChain?.posted?.broadCategory ??
          (mechanism ? broadCategoryOf({ title: item.itemName ?? mechanism, category: mechanism, keyword: mechanism }) : undefined);
        const status = normalizeOrderStatus(order.orderStatus);
        const validated = source === 'shopee-api-validated';
        const api = source.startsWith('shopee-api');
        // API BR devolve preço em centavos e comissão em 1/100000 de real
        // (caso real 21/12: itemPrice 12299 = R$ 122,99; comissão
        // 1291395 = R$ 12,91395). CSV oficial já vem em reais.
        const money = (value: number | undefined) => value === undefined ? undefined : api ? value / 100000 : value;
        const rawEstimated = finite(item.itemTotalCommission) ??
          (items.length === 1 ? finite(conv.estimatedTotalCommission ?? conv.totalCommission ?? conv.grossCommission) : undefined);
        const estimatedCommission = money(rawEstimated);
        const netRaw = finite(conv.netCommission);
        const netCommission = netRaw === undefined ? undefined : round2(money(netRaw)!);
        const record: ConversionResultRecord = {
          key: recordKey,
          conversionHash: conv.conversionId ? hashResultId(String(conv.conversionId)) : undefined,
          orderHash: order.orderId ? hashResultId(String(order.orderId)) : undefined,
          source, attribution, status,
          ...(purchaseAt ? { purchaseAt } : {}),
          ...(clickAt ? { clickAt } : {}),
          ...(itemId ? { itemId } : {}),
          ...(item.itemName ? { itemName: item.itemName.slice(0, 180) } : {}),
          ...(item.shopId ? { shopId: String(item.shopId) } : {}),
          ...(item.shopName ? { shopName: item.shopName.slice(0, 120) } : {}),
          ...(mechanism ? { mechanism } : {}),
          ...(category ? { category } : {}),
          sourceProfile: directChain?.source ?? subChain.source ??
            (subChain.mechanism ? productSources.get(subChain.mechanism) : undefined),
          channel: subChain.channel ?? directChain?.channel ?? (conv.channel ? slug(conv.channel) : undefined),
          subIds,
          qty: Math.max(0, finite(item.qty) ?? 1),
          itemPrice: finite(item.itemPrice) !== undefined ? round2(api ? finite(item.itemPrice)! / 100 : finite(item.itemPrice)!) : undefined,
          estimatedCommission: estimatedCommission !== undefined ? round2(estimatedCommission) : undefined,
          // COMPLETED no conversionReport ainda não é comissão validada;
          // aprovada só no validatedReport.
          approvedCommission: validated
            ? round2(money(finite(conv.netCommission)) ?? estimatedCommission ?? 0) : undefined,
          ...(netCommission !== undefined ? { netCommission } : {}),
          ...(conv.contentType ? { contentType: conv.contentType } : {}),
          refundAmount: finite(item.refundAmount) !== undefined ? round2(money(finite(item.refundAmount))!) : undefined,
          ...(item.attributionType ? { attributionType: item.attributionType } : {}),
          ...(conv.validationId ? { validationId: String(conv.validationId) } : {}),
          importedAt,
          updatedAt: importedAt,
        };
        const existing = state.conversionResults![recordKey];
        if (existing) {
          updated++;
          // Validated report é a palavra final de comissão; conversion
          // posterior não apaga netCommission já validado.
          if ((existing.source === 'shopee-api-validated' || existing.validationId) && existing.approvedCommission !== undefined && record.approvedCommission === undefined) {
            record.approvedCommission = existing.approvedCommission;
          }
          // Merge entre fontes (API x CSV): preserva o que a nova fonte
          // não traz — hash de conversão da API, comissão líquida, canal
          // e tipo de conteúdo já conhecidos do mesmo pedido+item.
          if (!record.conversionHash && existing.conversionHash) record.conversionHash = existing.conversionHash;
          if (!record.orderHash && existing.orderHash) record.orderHash = existing.orderHash;
          if (record.netCommission === undefined && existing.netCommission !== undefined) record.netCommission = existing.netCommission;
          if (!record.contentType && existing.contentType) record.contentType = existing.contentType;
          if (!record.channel && existing.channel) record.channel = existing.channel;
          record.importedAt = existing.importedAt;
        } else inserted++;
        state.conversionResults![recordKey] = record;
        if (dedupKey) orderItemIndex.set(dedupKey, recordKey);
      }
    }
  }
  const checksum = hashResultId(JSON.stringify(conversions));
  const summary: ImportSummary = {
    source, rows, inserted, updated, skipped, direct, subidChain, aggregateOnly, checksum,
    ...(times.length ? { periodStart: [...times].sort()[0], periodEnd: [...times].sort().at(-1) } : {}),
  };
  registerImport(state, summary, importedAt);
  rebuildResultAggregates(state, importedAt);
  return summary;
}

export function importClicks(
  state: PilotState,
  clicks: RawClick[],
  source: ResultSourceKind = 'shopee-csv-clicks',
  importedAt = new Date().toISOString(),
): ImportSummary {
  ensureResultState(state);
  let inserted = 0, updated = 0, skipped = 0, direct = 0, subidChain = 0, aggregateOnly = 0;
  const times: string[] = [];
  // Produto→fonte do registro (cadeia única não carrega fonte).
  const productSources = sourceByProductSlug(state);
  for (const click of clicks) {
    const clickAt = parseResultTime(click.clickTime);
    if (clickAt) times.push(clickAt);
    const itemId = click.itemId ? String(click.itemId) : undefined;
    const subIds = parseSubIds(click.subIds ?? click.utmContent);
    const subChain = chainFromSubIds(subIds);
    const directChain = postedChain(state, itemId, clickAt);
    const attribution = directChain ? 'direct-item' as const
      : (subChain.channel || subChain.mechanism || subChain.source || click.channel) ? 'subid-chain' as const
      : 'aggregate-only' as const;
    if (attribution === 'direct-item') direct++;
    else if (attribution === 'subid-chain') subidChain++;
    else aggregateOnly++;
    const rawKey = click.clickId
      ? `click|${click.clickId}`
      : ['click', clickAt ?? '', itemId ?? '', click.itemName ?? '', subIds.join('|'), click.clicks ?? 1].join('|');
    if (!clickAt && !itemId && !subIds.length) { skipped++; continue; }
    const key = hashResultId(rawKey);
    const mechanism = directChain?.mechanism ?? subChain.mechanism ??
      (click.itemName ? mechanismOf({ title: click.itemName, category: '', keyword: '' }) : undefined);
    const record: ClickResultRecord = {
      key, source, attribution,
      ...(clickAt ? { clickAt } : {}),
      ...(itemId ? { itemId } : {}),
      ...(click.itemName ? { itemName: click.itemName.slice(0, 180) } : {}),
      ...(click.shopId ? { shopId: String(click.shopId) } : {}),
      ...(click.shopName ? { shopName: click.shopName.slice(0, 120) } : {}),
      ...(mechanism ? { mechanism } : {}),
      category: directChain?.posted?.broadCategory ??
        (mechanism ? broadCategoryOf({ title: click.itemName ?? mechanism, category: mechanism, keyword: mechanism }) : undefined),
      sourceProfile: directChain?.source ?? subChain.source ??
        (subChain.mechanism ? productSources.get(subChain.mechanism) : undefined),
      channel: slug(click.channel ?? '') || subChain.channel || directChain?.channel,
      subIds,
      clicks: Math.max(1, Math.round(finite(click.clicks) ?? 1)),
      importedAt, updatedAt: importedAt,
    };
    if (state.clickResults![key]) { updated++; record.importedAt = state.clickResults![key].importedAt; }
    else inserted++;
    state.clickResults![key] = record;
  }
  // Cap de retenção: mantém os 20 mil cliques mais recentes por data/importação.
  const entries = Object.entries(state.clickResults!).sort((a, b) =>
    String(b[1].clickAt ?? b[1].importedAt).localeCompare(String(a[1].clickAt ?? a[1].importedAt)));
  if (entries.length > 20000) state.clickResults = Object.fromEntries(entries.slice(0, 20000));
  const summary: ImportSummary = {
    source, rows: clicks.length, inserted, updated, skipped, direct, subidChain, aggregateOnly,
    checksum: hashResultId(JSON.stringify(clicks)),
    ...(times.length ? { periodStart: [...times].sort()[0], periodEnd: [...times].sort().at(-1) } : {}),
  };
  registerImport(state, summary, importedAt);
  rebuildResultAggregates(state, importedAt);
  return summary;
}

function registerImport(state: PilotState, summary: ImportSummary, importedAt: string): void {
  ensureResultState(state);
  const id = `${summary.source}:${summary.checksum}`;
  const record: ResultImportRecord = { id, ...summary, importedAt };
  state.resultImports![id] = record;
  state.lastResultImportAt = importedAt;
}

function emptyAggregate(key: string): ResultAggregate {
  return {
    key, posts: 0, clicks: 0, orders: 0, completedOrders: 0, pendingOrders: 0,
    cancelledOrders: 0, unpaidOrders: 0, qty: 0, estimatedCommission: 0,
    approvedCommission: 0, refundAmount: 0, directOrders: 0, indirectOrders: 0,
    calibration: 0, samplePosts: 0, sampleClicks: 0, sampleOrders: 0,
  };
}
function aggregateFor(map: Record<string, ResultAggregate>, key: string | undefined): ResultAggregate | null {
  if (!key) return null;
  return map[key] ?? (map[key] = emptyAggregate(key));
}

/**
 * Recalibração com amostra mínima e shrinkage. Sem amostra, zero.
 * Sinal: comissão aprovada/post, conversão clique->pedido concluído,
 * cliques/post e taxa de cancelamento, contra a mediana operacional
 * implícita da Zappa. Teto ±5 para não derrubar pisos/diferencial.
 */
export function calibrationFor(
  agg: ResultAggregate,
  kind: keyof typeof RESULT_MIN_SAMPLES,
): number {
  const min = RESULT_MIN_SAMPLES[kind];
  const sampleOk = agg.posts >= min.posts && (agg.clicks >= min.clicks || agg.orders >= min.orders);
  if (!sampleOk) return 0;
  const posts = Math.max(1, agg.posts);
  const clicksPerPost = agg.clicks / posts;
  const effectiveCommission = agg.approvedCommission > 0 ? agg.approvedCommission : agg.orders > 0 ? agg.estimatedCommission * (agg.completedOrders / agg.orders) : 0;
  const approvedPerPost = effectiveCommission / posts;
  const conversion = agg.clicks > 0 ? agg.completedOrders / agg.clicks : 0;
  const cancelRate = agg.orders > 0 ? agg.cancelledOrders / agg.orders : 0;
  let raw = 0;
  raw += Math.min(2.5, Math.log10(approvedPerPost + 1) * 3);
  raw += conversion >= 0.05 ? 2 : conversion >= 0.02 ? 1 : conversion > 0 ? 0.3 : agg.clicks >= min.clicks ? -2 : 0;
  raw += clicksPerPost >= 20 ? 1.5 : clicksPerPost >= 8 ? 0.8 : clicksPerPost < 2 && agg.clicks > 0 ? -1.5 : 0;
  raw -= cancelRate >= 0.5 ? 2.5 : cancelRate >= 0.3 ? 1.5 : cancelRate >= 0.15 ? 0.7 : 0;
  const evidence = Math.max(agg.clicks / min.clicks, agg.orders / min.orders, agg.posts / min.posts);
  const shrinkage = evidence / (evidence + 1);
  return Math.round(Math.max(-5, Math.min(5, raw * shrinkage)) * 10) / 10;
}

export function rebuildResultAggregates(state: PilotState, at = new Date().toISOString()): void {
  ensureResultState(state);
  const aggregates = { mechanism: {}, category: {}, source: {}, channel: {}, product: {}, listing: {} } as NonNullable<PilotState['resultAggregates']>;
  const postedByMechanism = new Map<string, number>();
  for (const [itemId, posted] of Object.entries(state.posted)) {
    const mechanism = posted.mechanism ?? mechanismOf(posted);
    const category = posted.broadCategory ?? broadCategoryOf(posted);
    const source = posted.referenceProfile ? slug(posted.referenceProfile) : posted.discoverySource ?? posted.discoveryLane ?? 'core';
    postedByMechanism.set(mechanism, (postedByMechanism.get(mechanism) ?? 0) + 1);
    for (const [kind, key] of [
      ['mechanism', mechanism], ['category', category], ['source', source],
      ['channel', 'telegram'], ['product', itemId],
    ] as const) {
      const agg = aggregateFor(aggregates[kind], key)!;
      agg.posts++;
      agg.lastPostedAt = !agg.lastPostedAt || posted.postedAt > agg.lastPostedAt ? posted.postedAt : agg.lastPostedAt;
    }
  }
  for (const click of Object.values(state.clickResults ?? {})) {
    const targets: [keyof typeof aggregates, string | undefined][] = [
      ['product', click.itemId], ['listing', click.shopId ?? click.shopName],
      ['channel', click.channel],
    ];
    if (click.attribution !== 'aggregate-only') {
      targets.push(['mechanism', click.mechanism], ['category', click.category], ['source', click.sourceProfile]);
    }
    for (const [kind, key] of targets) {
      const agg = aggregateFor(aggregates[kind], key);
      if (agg) agg.clicks += click.clicks;
    }
  }
  for (const conv of Object.values(state.conversionResults ?? {})) {
    const targets: [keyof typeof aggregates, string | undefined][] = [
      ['product', conv.itemId], ['listing', conv.shopId ?? conv.shopName],
      ['channel', conv.channel],
    ];
    if (conv.attribution !== 'aggregate-only') {
      targets.push(['mechanism', conv.mechanism], ['category', conv.category], ['source', conv.sourceProfile]);
    }
    for (const [kind, key] of targets) {
      const agg = aggregateFor(aggregates[kind], key);
      if (!agg) continue;
      agg.orders++;
      agg.qty += conv.qty;
      if (conv.status === 'COMPLETED') agg.completedOrders++;
      else if (conv.status === 'PENDING') agg.pendingOrders++;
      else if (conv.status === 'CANCELLED') agg.cancelledOrders++;
      else if (conv.status === 'UNPAID') agg.unpaidOrders++;
      agg.estimatedCommission = round2(agg.estimatedCommission + (conv.estimatedCommission ?? 0));
      agg.approvedCommission = round2(agg.approvedCommission + (conv.approvedCommission ?? 0));
      agg.refundAmount = round2(agg.refundAmount + (conv.refundAmount ?? 0));
      if (conv.attribution === 'direct-item') agg.directOrders++;
      else if (conv.attribution === 'subid-chain') agg.indirectOrders++;
    }
  }
  for (const kind of ['mechanism', 'category', 'source', 'channel'] as const) {
    for (const agg of Object.values(aggregates[kind])) {
      agg.samplePosts = agg.posts;
      agg.sampleClicks = agg.clicks;
      agg.sampleOrders = agg.orders;
      agg.conversionRate = agg.clicks > 0 ? round4(agg.completedOrders / agg.clicks) : undefined;
      agg.cancellationRate = agg.orders > 0 ? round4(agg.cancelledOrders / agg.orders) : undefined;
      agg.calibration = calibrationFor(agg, kind);
      agg.updatedAt = at;
    }
  }
  for (const kind of ['product', 'listing'] as const) {
    for (const agg of Object.values(aggregates[kind])) {
      agg.samplePosts = agg.posts; agg.sampleClicks = agg.clicks; agg.sampleOrders = agg.orders;
      agg.conversionRate = agg.clicks > 0 ? round4(agg.completedOrders / agg.clicks) : undefined;
      agg.cancellationRate = agg.orders > 0 ? round4(agg.cancelledOrders / agg.orders) : undefined;
      agg.updatedAt = at;
    }
  }
  state.resultAggregates = aggregates;

  // Compatibilidade com aprendizado existente: mechanismResults passa a
  // ser espelho do agregado real (posts históricos + resultado oficial).
  // Entradas manuais antigas sem fonte oficial não são apagadas se ainda
  // não houver nenhum registro oficial para o mecanismo.
  const previous = state.mechanismResults ?? {};
  const next: Record<string, MechanismResult> = {};
  for (const [mechanism, agg] of Object.entries(aggregates.mechanism)) {
    const old = previous[mechanism];
    const hasOfficial = agg.clicks > 0 || agg.orders > 0 || agg.approvedCommission > 0;
    next[mechanism] = {
      posts: Math.max(agg.posts, old?.posts ?? 0),
      clicks: hasOfficial ? agg.clicks : old?.clicks ?? 0,
      entries: old?.entries ?? 0,
      sales: hasOfficial ? agg.completedOrders : old?.sales ?? 0,
      commission: hasOfficial ? agg.approvedCommission : old?.commission ?? 0,
      orders: agg.orders, completedOrders: agg.completedOrders,
      pendingOrders: agg.pendingOrders, cancelledOrders: agg.cancelledOrders,
      unpaidOrders: agg.unpaidOrders, estimatedCommission: agg.estimatedCommission,
      approvedCommission: agg.approvedCommission, refundAmount: agg.refundAmount,
      calibration: agg.calibration,
      lastPostedAt: agg.lastPostedAt ?? old?.lastPostedAt,
      updatedAt: at,
    };
  }
  for (const [mechanism, old] of Object.entries(previous)) if (!next[mechanism]) next[mechanism] = old;
  state.mechanismResults = next;
}

export function resultCalibrationForOffer(
  state: PilotState,
  input: { mechanism: string; category: string; source?: string },
): { mechanism: number; category: number; source: number; total: number } {
  const mechanism = state.resultAggregates?.mechanism[input.mechanism]?.calibration ?? 0;
  const category = state.resultAggregates?.category[input.category]?.calibration ?? 0;
  const source = input.source ? state.resultAggregates?.source[slug(input.source)]?.calibration ?? 0 : 0;
  // Mecanismo manda; categoria/fonte só ajustam margem. Teto total ±5.
  const total = Math.round(Math.max(-5, Math.min(5, mechanism + category * 0.35 + source * 0.35)) * 10) / 10;
  return { mechanism, category, source, total };
}

/** CSV oficial (vendas ou cliques), delimitador , ; ou tab, aspas e BOM. */
export function parseCsv(text: string): Record<string, string>[] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const delimiter = [';', ',', '\t'].sort((a, b) =>
    firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim()));
  if (nonEmpty.length < 2) return [];
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((cells) => Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()])));
}
// O '(R$)' dos cabeçalhos do portal ("Preço(R$)", "Comissão total do
// pedido(R$)") é removido antes de slugificar: sem isso o sufixo vira um
// 'r' fantasma e nenhum alias casa ('precor' em vez de 'preco').
const headerKey = (s: string) => slug(s.replace(/\(R\$\)/gi, '')).replace(/-/g, '');
function pick(row: Record<string, string>, aliases: string[]): string | undefined {
  const byKey = new Map(Object.entries(row).map(([k, v]) => [headerKey(k), v]));
  for (const alias of aliases) {
    const value = byKey.get(headerKey(alias));
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
}
export function conversionsFromCsv(text: string): RawConversion[] {
  return parseCsv(text).map((row) => {
    const status = pick(row, ['orderStatus', 'order status', 'status do pedido', 'status', 'situação', 'situacao']);
    // Relatório de Comissão do portal traz três comissões distintas:
    // total do item, total do pedido e líquida do afiliado. A líquida é
    // o dinheiro final do afiliado; a do item é a base por linha.
    const netCommission = parseResultNumber(pick(row, [
      'netCommission', 'comissão líquida do afiliado', 'comissao liquida do afiliado',
      'comissão líquida', 'comissao liquida',
    ]));
    const itemCommission = parseResultNumber(pick(row, [
      'itemTotalCommission', 'comissão total do item', 'comissao total do item',
    ]));
    const orderCommission = parseResultNumber(pick(row, [
      'totalCommission', 'comissão total do pedido', 'comissao total do pedido',
    ]));
    const commission = itemCommission ?? orderCommission ?? parseResultNumber(pick(row, [
      'estimatedTotalCommission', 'grossCommission',
      'comissão total', 'comissao total', 'comissão estimada', 'comissao estimada', 'comissão', 'comissao',
    ])) ?? netCommission;
    return {
      conversionId: pick(row, ['conversionId', 'conversion id', 'id da conversão', 'id conversao']),
      purchaseTime: pick(row, ['purchaseTime', 'purchase time', 'data da compra', 'hora da compra', 'data do pedido', 'order time', 'horário do pedido', 'horario do pedido']),
      clickTime: pick(row, ['clickTime', 'click time', 'data do clique', 'hora do clique', 'tempo dos cliques']),
      utmContent: pick(row, ['utmContent', 'utm_content', 'subId', 'sub_id', 'sub id', 'Sub_id1', 'sub_id1']),
      subIds: parseSubIds([
        pick(row, ['sub_id1', 'Sub ID 1']), pick(row, ['sub_id2', 'Sub ID 2']),
        pick(row, ['sub_id3', 'Sub ID 3']), pick(row, ['sub_id4', 'Sub ID 4']),
        pick(row, ['sub_id5', 'Sub ID 5']),
      ].filter(Boolean).join('|') || pick(row, ['utmContent', 'utm_content', 'subId', 'sub_id'])),
      totalCommission: orderCommission ?? commission,
      ...(netCommission !== undefined ? { netCommission } : {}),
      channel: pick(row, ['channel', 'canal']),
      contentType: pick(row, ['contentType', 'content type', 'tipo de conteúdo', 'tipo de conteudo']),
      orders: [{
        orderId: pick(row, ['orderId', 'order id', 'id do pedido', 'número do pedido', 'numero do pedido']),
        orderStatus: status,
        items: [{
          itemId: pick(row, ['itemId', 'item id', 'id do item', 'id do produto', 'product id']),
          itemName: pick(row, ['itemName', 'item name', 'nome do item', 'nome do produto', 'produto']),
          shopId: pick(row, ['shopId', 'shop id', 'id da loja']),
          shopName: pick(row, ['shopName', 'shop name', 'nome da loja', 'loja']),
          itemPrice: parseResultNumber(pick(row, ['itemPrice', 'preço do item', 'preco do item', 'preço', 'preco'])),
          qty: parseResultNumber(pick(row, ['qty', 'quantity', 'quantidade', 'qtd'])),
          itemTotalCommission: commission,
          refundAmount: parseResultNumber(pick(row, ['refundAmount', 'reembolso', 'valor do reembolso', 'valor de reembolso'])),
          attributionType: pick(row, ['attributionType', 'tipo de atribuição', 'tipo de atribuicao', 'atribuição']),
        }],
      }],
    };
  });
}
export function clicksFromCsv(text: string): RawClick[] {
  return parseCsv(text).map((row) => ({
    clickId: pick(row, ['clickId', 'click id', 'id do clique', 'id dos cliques']),
    clickTime: pick(row, ['clickTime', 'click time', 'data do clique', 'hora do clique', 'tempo dos cliques', 'data', 'date']),
    itemId: pick(row, ['itemId', 'item id', 'id do item', 'id do produto', 'product id']),
    itemName: pick(row, ['itemName', 'item name', 'nome do item', 'nome do produto', 'produto']),
    shopId: pick(row, ['shopId', 'shop id', 'id da loja']),
    shopName: pick(row, ['shopName', 'shop name', 'nome da loja', 'loja']),
    utmContent: pick(row, ['utmContent', 'utm_content', 'subId', 'sub_id', 'sub id']),
    subIds: parseSubIds([
      pick(row, ['sub_id1', 'Sub ID 1']), pick(row, ['sub_id2', 'Sub ID 2']),
      pick(row, ['sub_id3', 'Sub ID 3']), pick(row, ['sub_id4', 'Sub ID 4']),
      pick(row, ['sub_id5', 'Sub ID 5']),
    ].filter(Boolean).join('|') || pick(row, ['utmContent', 'utm_content', 'subId', 'sub_id'])),
    channel: pick(row, ['channel', 'canal', 'source', 'origem']),
    clicks: parseResultNumber(pick(row, ['clicks', 'cliques', 'total de cliques', 'click count'])),
  }));
}
export function detectCsvKind(text: string): 'sales' | 'clicks' | 'commission' {
  const head = slug(text.slice(0, 2000));
  // Relatório de Comissão (Affiliate Commission Report) tem as colunas
  // de comissão do pedido/líquida do afiliado — é ele que alimenta a
  // Espiã Compradora (direta x indireta), não o CSV genérico de vendas.
  if (/comissao-liquida|comissao-total-do-pedido|comissao-total-do-item/.test(head)) return 'commission';
  return /order|pedido|commission|comissao|conversion|conversao/.test(head) ? 'sales' : 'clicks';
}
