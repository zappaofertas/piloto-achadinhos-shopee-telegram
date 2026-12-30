/**
 * Radar fase 4 — importador de resultado real.
 *
 * Uso:
 *   node dist/import-results.js --api --days 90
 *   node dist/import-results.js --validated 12345
 *   node dist/import-results.js --csv relatorio-vendas.csv
 *   node dist/import-results.js --csv relatorio-cliques.csv --type clicks
 *   node dist/import-results.js --csv relatorio-comissao.csv --type commission
 *   node dist/import-results.js --api --days 90 --dry-run
 *
 * API: conversionReport oficial (pedidos/comissão estimada/status).
 * Cliques não têm endpoint na Affiliate Open API: só CSV oficial do
 * Portal do Afiliado (Relatório de Cliques). Sem credencial/arquivo,
 * falha limpa e não inventa métrica.
 *
 * Relatório de Comissão (Affiliate Commission Report, CSV do portal):
 * é a fonte da Espiã Compradora (src/espia.ts) — traz Sub_id1..5, Canal
 * e comissão líquida do afiliado por pedido+item, que a API não expõe
 * nesse formato. Deduplicação por ID do pedido + ID do item faz o CSV
 * convergir com o registro da API do mesmo pedido (atualiza, não
 * duplica). Rotina: baixar junto de cada importação de cliques e rodar
 * `npm run import-results -- --csv <arquivo> --type commission`; a
 * leitura sai com `npm run espia`. Ver docs/espia-compradora.md.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, hasShopeeCredentials } from './config.js';
import { ShopeeClient } from './shopee.js';
import { loadState, saveState, DEFAULT_STATE_PATH } from './state.js';
import {
  clicksFromCsv, conversionsFromCsv, detectCsvKind, importClicks, importConversions,
  type ImportSummary,
} from './results.js';

export interface ImportResultsOptions {
  api?: boolean;
  days?: number;
  validatedId?: number;
  csvPath?: string;
  csvType?: 'auto' | 'sales' | 'clicks' | 'commission';
  statePath?: string;
  dryRun?: boolean;
  now?: Date;
  log?: (msg: string) => void;
  client?: Pick<ShopeeClient, 'fetchConversionReport' | 'fetchValidatedReport'>;
  readCsv?: (path: string) => string;
}

export async function importResults(opts: ImportResultsOptions = {}): Promise<ImportSummary[]> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const now = opts.now ?? new Date();
  const statePath = opts.statePath ?? DEFAULT_STATE_PATH;
  const state = loadState(statePath);
  const summaries: ImportSummary[] = [];
  const cfg = loadConfig();
  const client = opts.client ?? new ShopeeClient(cfg);

  if (opts.api) {
    if (!opts.client && !hasShopeeCredentials(cfg)) {
      throw new Error('Importação API bloqueada: SHOPEE_APP_ID/SHOPEE_APP_SECRET ausentes neste ambiente. Rode no workflow import-results (GitHub Secrets) ou exporte o CSV oficial do Portal do Afiliado.');
    }
    const days = Math.max(1, Math.min(90, Math.floor(opts.days ?? 90)));
    const end = now;
    const start = new Date(end.getTime() - days * 86400000);
    const conversions = await client.fetchConversionReport(start, end);
    summaries.push(importConversions(state, conversions, 'shopee-api-conversion', now.toISOString()));
    log(`[resultados] conversionReport ${days}d: ${conversions.length} conversão(ões) oficiais.`);
  }
  if (opts.validatedId !== undefined) {
    if (!opts.client && !hasShopeeCredentials(cfg)) {
      throw new Error('Validated report bloqueado: SHOPEE_APP_ID/SHOPEE_APP_SECRET ausentes neste ambiente.');
    }
    const validated = await client.fetchValidatedReport(opts.validatedId);
    summaries.push(importConversions(state, validated, 'shopee-api-validated', now.toISOString()));
    log(`[resultados] validatedReport ${opts.validatedId}: ${validated.length} conversão(ões) validadas.`);
  }
  if (opts.csvPath) {
    const text = opts.readCsv ? opts.readCsv(opts.csvPath) : readFileSync(opts.csvPath, 'utf-8');
    const kind = !opts.csvType || opts.csvType === 'auto' ? detectCsvKind(text) : opts.csvType;
    if (kind === 'commission') {
      const conversions = conversionsFromCsv(text);
      summaries.push(importConversions(state, conversions, 'shopee-csv-commission', now.toISOString()));
      log(`[resultados] CSV comissão (Espiã): ${conversions.length} linha(s).`);
    } else if (kind === 'sales') {
      const conversions = conversionsFromCsv(text);
      summaries.push(importConversions(state, conversions, 'shopee-csv-sales', now.toISOString()));
      log(`[resultados] CSV vendas: ${conversions.length} linha(s).`);
    } else {
      const clicks = clicksFromCsv(text);
      summaries.push(importClicks(state, clicks, 'shopee-csv-clicks', now.toISOString()));
      log(`[resultados] CSV cliques: ${clicks.length} linha(s).`);
    }
  }
  if (!summaries.length) {
    throw new Error('Nada para importar: use --api, --validated <id> ou --csv <arquivo>.');
  }
  if (!opts.dryRun) saveState(state, statePath);
  for (const s of summaries) {
    log(`[resultados] ${s.source}: linhas=${s.rows} novas=${s.inserted} atualizadas=${s.updated} ignoradas=${s.skipped} direta=${s.direct} subid=${s.subidChain} agregado=${s.aggregateOnly}${opts.dryRun ? ' (dry-run, estado não salvo)' : ''}`);
  }
  return summaries;
}

export function parseImportArgs(argv: string[]): ImportResultsOptions {
  const opts: ImportResultsOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--api') opts.api = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--days') opts.days = Number(argv[++i]);
    else if (arg === '--validated') opts.validatedId = Number(argv[++i]);
    else if (arg === '--csv') opts.csvPath = argv[++i];
    else if (arg === '--type') opts.csvType = argv[++i] as ImportResultsOptions['csvType'];
    else if (arg === '--state') opts.statePath = argv[++i];
  }
  if (process.env.RESULT_IMPORT_DAYS && opts.days === undefined) opts.days = Number(process.env.RESULT_IMPORT_DAYS);
  if (process.env.RESULT_VALIDATION_ID && opts.validatedId === undefined) {
    const id = Number(process.env.RESULT_VALIDATION_ID);
    if (Number.isFinite(id) && id > 0) opts.validatedId = id;
  }
  return opts;
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  importResults(parseImportArgs(process.argv.slice(2)))
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`[resultados] Importação falhou: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
