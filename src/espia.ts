/**
 * Espiã Compradora — leitura direta x indireta das conversões reais.
 *
 * "Espiã" porque ela enxerga o que a vitrine não mostra: o que o
 * comprador REALMENTE comprou depois do clique, não só o que foi
 * anunciado. Nasce sobre os registros normalizados de conversão
 * (state.conversionResults, importados de dado oficial Shopee: API
 * conversionReport e Relatório de Comissão do Portal do Afiliado).
 *
 * Classificação de cada pedido (por item comprado):
 * - DIRETA: o item comprado é o item do post/link de origem — a
 *   atribuição 'direct-item' do Radar (item casa com post da Zappa na
 *   janela de atribuição). É a venda do produto anunciado.
 * - INDIRETA: a origem é comprovada pela cadeia de Sub ID
 *   ('subid-chain': fabio|canal|produto|cliquepremiado desde
 *   2026-12-31; legada zappa|canal|mecanismo|fonte nos dados
 *   anteriores), mas o item comprado é OUTRO — o clique no post X
 *   rendeu a compra do produto Y. O Radar credita canal/fonte; o
 *   mecanismo registrado é o do item comprado, nunca o do anunciado.
 *   Na cadeia única a fonte não vem no link: ela é resolvida pelo
 *   registro produto→fonte de `state.posted` (results.ts), e fica
 *   ausente quando o registro é ambíguo — nunca inventada.
 * - SEM ATRIBUIÇÃO: sem Sub ID e sem item de origem conhecido
 *   ('aggregate-only') — o caso legado. Entra no total da conta, mas
 *   NÃO prova origem nenhuma: nem direta, nem indireta. O "Tipo de
 *   atribuição" da Shopee (ex.: "Pedido na mesma loja") descreve a
 *   relação com a loja, não com a Zappa, e não muda esta classe.
 *
 * O canal gravado no registro pode vir do Sub ID (cadeia Zappa) ou do
 * campo Canal do Relatório de Comissão (rótulo da própria Shopee,
 * ex.: Shopeevideo-Shopee). O segundo é descritivo e aparece na
 * leitura agregado à parte — não transforma SEM ATRIBUIÇÃO em origem.
 *
 * Uso: node dist/espia.js [--state data/state.json] [--out leitura.md]
 */
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadState, DEFAULT_STATE_PATH } from './state.js';
import type { ConversionResultRecord, PilotState } from './types.js';

export type EspiaClass = 'direta' | 'indireta' | 'sem-atribuicao';

export function classifyEspia(rec: ConversionResultRecord): EspiaClass {
  if (rec.attribution === 'direct-item') return 'direta';
  if (rec.attribution === 'subid-chain') return 'indireta';
  return 'sem-atribuicao';
}

/** Comissão que vale para a leitura: líquida do afiliado > estimada > aprovada. */
export function espiaCommission(rec: ConversionResultRecord): number {
  return rec.netCommission ?? rec.estimatedCommission ?? rec.approvedCommission ?? 0;
}

export interface EspiaBucket {
  orders: number; completedOrders: number; pendingOrders: number;
  cancelledOrders: number; unpaidOrders: number; qty: number;
  grossAmount: number; commission: number;
}
export interface EspiaOriginRow extends EspiaBucket { origin: string; directOrders: number; indirectOrders: number }
export interface EspiaChannelRow extends EspiaBucket { channel: string }
export interface EspiaProductRow {
  itemId?: string; itemName?: string; itemPrice?: number; qty: number;
  commission: number; status: string; purchaseAt?: string;
  origin?: string; channel?: string; shopeeAttributionType?: string;
}
export interface EspiaReading {
  generatedAt: string;
  totals: EspiaBucket;
  byClass: Record<EspiaClass, EspiaBucket>;
  byChannel: EspiaChannelRow[];
  byOrigin: EspiaOriginRow[];
  indirectProducts: EspiaProductRow[];
  unattributedProducts: EspiaProductRow[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
function emptyBucket(): EspiaBucket {
  return { orders: 0, completedOrders: 0, pendingOrders: 0, cancelledOrders: 0, unpaidOrders: 0, qty: 0, grossAmount: 0, commission: 0 };
}
function addTo(bucket: EspiaBucket, rec: ConversionResultRecord): void {
  bucket.orders++;
  if (rec.status === 'COMPLETED') bucket.completedOrders++;
  else if (rec.status === 'PENDING') bucket.pendingOrders++;
  else if (rec.status === 'CANCELLED') bucket.cancelledOrders++;
  else if (rec.status === 'UNPAID') bucket.unpaidOrders++;
  bucket.qty += rec.qty;
  bucket.grossAmount = round2(bucket.grossAmount + (rec.itemPrice ?? 0) * rec.qty);
  bucket.commission = round2(bucket.commission + espiaCommission(rec));
}
/** Origem comprovada pela cadeia: canal|mecanismo|fonte do registro atribuído. */
function originOf(rec: ConversionResultRecord): string {
  return [rec.channel ?? '—', rec.mechanism ?? '—', rec.sourceProfile ?? '—'].join('|');
}
function productRow(rec: ConversionResultRecord, attributed: boolean): EspiaProductRow {
  return {
    ...(rec.itemId ? { itemId: rec.itemId } : {}),
    ...(rec.itemName ? { itemName: rec.itemName } : {}),
    ...(rec.itemPrice !== undefined ? { itemPrice: rec.itemPrice } : {}),
    qty: rec.qty,
    commission: espiaCommission(rec),
    status: rec.status,
    ...(rec.purchaseAt ? { purchaseAt: rec.purchaseAt } : {}),
    ...(attributed ? { origin: originOf(rec) } : {}),
    ...(rec.channel ? { channel: rec.channel } : {}),
    ...(rec.attributionType ? { shopeeAttributionType: rec.attributionType } : {}),
  };
}

export function buildEspiaReading(state: PilotState, generatedAt = new Date().toISOString()): EspiaReading {
  const totals = emptyBucket();
  const byClass: Record<EspiaClass, EspiaBucket> = {
    'direta': emptyBucket(), 'indireta': emptyBucket(), 'sem-atribuicao': emptyBucket(),
  };
  const channelMap = new Map<string, EspiaChannelRow>();
  const originMap = new Map<string, EspiaOriginRow>();
  const indirectProducts: EspiaProductRow[] = [];
  const unattributedProducts: EspiaProductRow[] = [];
  for (const rec of Object.values(state.conversionResults ?? {})) {
    const cls = classifyEspia(rec);
    addTo(totals, rec);
    addTo(byClass[cls], rec);
    if (rec.channel) {
      const row = channelMap.get(rec.channel) ?? { channel: rec.channel, ...emptyBucket() };
      addTo(row, rec);
      channelMap.set(rec.channel, row);
    }
    if (cls !== 'sem-atribuicao') {
      const origin = originOf(rec);
      const row = originMap.get(origin) ?? { origin, ...emptyBucket(), directOrders: 0, indirectOrders: 0 };
      addTo(row, rec);
      if (cls === 'direta') row.directOrders++;
      else row.indirectOrders++;
      originMap.set(origin, row);
    }
    if (cls === 'indireta') indirectProducts.push(productRow(rec, true));
    if (cls === 'sem-atribuicao') unattributedProducts.push(productRow(rec, false));
  }
  const byOrders = (a: EspiaBucket, b: EspiaBucket) => b.orders - a.orders || b.commission - a.commission;
  return {
    generatedAt,
    totals,
    byClass,
    byChannel: [...channelMap.values()].sort(byOrders),
    byOrigin: [...originMap.values()].sort(byOrders),
    indirectProducts: indirectProducts.sort((a, b) => b.commission - a.commission),
    unattributedProducts: unattributedProducts.sort((a, b) => b.commission - a.commission),
  };
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const CLASS_LABEL: Record<EspiaClass, string> = {
  'direta': 'DIRETA', 'indireta': 'INDIRETA', 'sem-atribuicao': 'SEM ATRIBUIÇÃO',
};

export function renderEspiaMarkdown(reading: EspiaReading): string {
  const t = reading.totals;
  const lines: string[] = [];
  lines.push('# Espiã Compradora — leitura direta × indireta');
  lines.push('');
  lines.push(`Gerada em ${reading.generatedAt} a partir das conversões oficiais importadas (API + Relatório de Comissão).`);
  lines.push('');
  lines.push('## Totais');
  lines.push('');
  lines.push(`- Pedidos (itens): **${t.orders}** — concluídos ${t.completedOrders}, pendentes ${t.pendingOrders}, cancelados ${t.cancelledOrders}, não pagos ${t.unpaidOrders}`);
  lines.push(`- Quantidade: ${t.qty} · Valor bruto comprado: **${brl(t.grossAmount)}** · Comissão (líquida quando houver, senão estimada): **${brl(t.commission)}**`);
  lines.push('');
  lines.push('## Por classe');
  lines.push('');
  lines.push('| Classe | Pedidos | Concluídos | Valor bruto | Comissão |');
  lines.push('|---|---|---|---|---|');
  for (const cls of ['direta', 'indireta', 'sem-atribuicao'] as EspiaClass[]) {
    const b = reading.byClass[cls];
    lines.push(`| ${CLASS_LABEL[cls]} | ${b.orders} | ${b.completedOrders} | ${brl(b.grossAmount)} | ${brl(b.commission)} |`);
  }
  lines.push('');
  lines.push('- **DIRETA**: item comprado = item do post/link de origem (a venda do produto anunciado).');
  lines.push('- **INDIRETA**: origem comprovada pelo Sub ID, mas o item comprado é outro (o clique rendeu compra diferente).');
  lines.push('- **SEM ATRIBUIÇÃO**: sem Sub ID e sem origem conhecida — o caso legado; conta no total, não prova origem.');
  lines.push('');
  lines.push('## Por origem comprovada (Sub ID / post)');
  lines.push('');
  if (reading.byOrigin.length) {
    lines.push('| Origem (canal\\|mecanismo\\|fonte) | Pedidos | Diretos | Indiretos | Comissão |');
    lines.push('|---|---|---|---|---|');
    for (const row of reading.byOrigin) {
      lines.push(`| ${row.origin} | ${row.orders} | ${row.directOrders} | ${row.indirectOrders} | ${brl(row.commission)} |`);
    }
  } else {
    lines.push('Nenhum pedido com origem comprovada ainda — toda a base importada é legado sem Sub ID.');
  }
  lines.push('');
  lines.push('## Por canal (rótulo registrado no pedido)');
  lines.push('');
  if (reading.byChannel.length) {
    lines.push('| Canal | Pedidos | Concluídos | Comissão |');
    lines.push('|---|---|---|---|');
    for (const row of reading.byChannel) {
      lines.push(`| ${row.channel} | ${row.orders} | ${row.completedOrders} | ${brl(row.commission)} |`);
    }
    lines.push('');
    lines.push('Canal vindo do Sub ID é a cadeia da operação (fabio|…|cliquepremiado; legada zappa|… nos dados até 2026-12-31); canal vindo do Relatório de Comissão é o rótulo da própria Shopee (descritivo, não prova origem).');
  } else {
    lines.push('Nenhum pedido com canal registrado.');
  }
  lines.push('');
  lines.push('## Produtos indiretos (comprados ≠ anunciados, com origem)');
  lines.push('');
  if (reading.indirectProducts.length) {
    lines.push('| Item | Nome | Preço | Comissão | Origem |');
    lines.push('|---|---|---|---|---|');
    for (const p of reading.indirectProducts) {
      lines.push(`| ${p.itemId ?? '—'} | ${(p.itemName ?? '—').slice(0, 80)} | ${p.itemPrice !== undefined ? brl(p.itemPrice) : '—'} | ${brl(p.commission)} | ${p.origin ?? '—'} |`);
    }
  } else {
    lines.push('Nenhum produto indireto identificado — sem pedidos com Sub ID, não há como provar compra diferente da anunciada.');
  }
  lines.push('');
  lines.push('## Produtos sem atribuição (legado)');
  lines.push('');
  if (reading.unattributedProducts.length) {
    lines.push('| Item | Nome | Preço | Comissão | Canal Shopee | Tipo de atribuição Shopee | Status |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const p of reading.unattributedProducts) {
      lines.push(`| ${p.itemId ?? '—'} | ${(p.itemName ?? '—').slice(0, 80)} | ${p.itemPrice !== undefined ? brl(p.itemPrice) : '—'} | ${brl(p.commission)} | ${p.channel ?? '—'} | ${p.shopeeAttributionType ?? '—'} | ${p.status} |`);
    }
  } else {
    lines.push('Nenhum pedido sem atribuição.');
  }
  lines.push('');
  return lines.join('\n');
}

export interface EspiaOptions { statePath?: string; outPath?: string; now?: Date }

export function runEspia(opts: EspiaOptions = {}): EspiaReading {
  const state = loadState(opts.statePath ?? DEFAULT_STATE_PATH);
  const reading = buildEspiaReading(state, (opts.now ?? new Date()).toISOString());
  const markdown = renderEspiaMarkdown(reading);
  if (opts.outPath) writeFileSync(opts.outPath, markdown, 'utf-8');
  else console.log(markdown);
  return reading;
}

export function parseEspiaArgs(argv: string[]): EspiaOptions {
  const opts: EspiaOptions = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--state') opts.statePath = argv[++i];
    else if (argv[i] === '--out') opts.outPath = argv[++i];
  }
  return opts;
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  try {
    runEspia(parseEspiaArgs(process.argv.slice(2)));
  } catch (err) {
    console.error(`[espia] Leitura falhou: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
