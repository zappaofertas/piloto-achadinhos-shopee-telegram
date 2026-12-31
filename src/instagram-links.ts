/**
 * Links das DMs do Instagram (ManyChat) com a cadeia de Sub IDs —
 * canal `instagram` (auditoria de superfícies 2026-12-30).
 *
 * Problema: as automações de DM colavam o link do post do Telegram
 * (ou links antigos sem cadeia): câmera e marca-texto sem cadeia
 * nenhuma, aquecedor com canal=telegram, tomada com link avulso sem
 * evidência de cadeia. Clique vindo de DM chegava aggregate-only e a
 * calibração do Radar não enxergava o canal instagram.
 *
 * Solução: gerar os links curtos DESSA superfície pela rota oficial
 * de superfície (surfaceLinksForState → generateShortLinkStrict
 * → cache data/surface-links.json), com a cadeia ÚNICA
 * `fabio|instagram|produto|cliquepremiado` (migração 2026-12-31; até
 * 2026-12-30 era `zappa|instagram|mecanismo|fonte`) do snapshot de
 * `posted` de cada item. Os links saem no log desta execução para
 * serem colados nas automações do ManyChat (a edição lá é manual,
 * fora deste repo). ATENÇÃO pós-migração: os links de DM gerados em
 * 2026-12-30 com a cadeia legada precisam ser REGERADOS por esta
 * rota e recolados no ManyChat — o cache v1 foi invalidado de
 * propósito (ver surface-links.ts).
 *
 * Uso:
 *   node dist/instagram-links.js                 (os 4 produtos das DMs)
 *   node dist/instagram-links.js --items 123,456 (itemIds específicos)
 *
 * Sem credenciais Shopee neste ambiente, falha limpa: rode no
 * workflow instagram-links (GitHub Secrets), como as páginas.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, hasShopeeCredentials } from './config.js';
import { loadState, DEFAULT_STATE_PATH } from './state.js';
import { surfaceLinksForState } from './surface-links.js';
import { subIdsForPosted } from './chain.js';
import type { PilotState } from './types.js';

/** Canal desta superfície na cadeia de Sub IDs. */
export const INSTAGRAM_DM_CANAL = 'instagram';

/**
 * Produtos com automação de DM ativa no ManyChat (2026-12-30):
 * câmera de bocal, aquecedor de caneca, marca-texto e tomada WOT12.
 */
export const INSTAGRAM_DM_DEFAULT_ITEMS: readonly string[] = [
  '58255712113', // câmera de bocal (VidaOutlet)
  '58214463579', // aquecedor de caneca — kit (caneca)
  '23197998299', // marca-texto conectável
  '23698370339', // tomada inteligente WOT12
];

export interface InstagramDmLinkResult {
  itemId: string;
  /** Cadeia completa aplicada (ex.: fabio|instagram|caneca|cliquepremiado). */
  chain: string;
  /** Link curto com a cadeia, ou null se a geração não resolveu. */
  url: string | null;
}

export interface InstagramDmLinksOptions {
  itemIds?: string[];
  statePath?: string;
  state?: PilotState;
  log?: (msg: string) => void;
  /** Injetável para testes; padrão é a rota oficial de superfície. */
  resolveLinks?: typeof surfaceLinksForState;
}

/**
 * Gera (ou lê do cache) os links de canal `instagram` dos itens
 * pedidos. Item fora do `posted` ou sem link resolvido volta com
 * url null — quem chama decide se isso é falha (a CLI sai com erro).
 */
export async function generateInstagramDmLinks(
  opts: InstagramDmLinksOptions = {},
): Promise<InstagramDmLinkResult[]> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const itemIds = opts.itemIds?.length ? [...opts.itemIds] : [...INSTAGRAM_DM_DEFAULT_ITEMS];
  const statePath = opts.statePath ?? DEFAULT_STATE_PATH;
  const state = opts.state ?? loadState(statePath);
  const resolveLinks = opts.resolveLinks ?? surfaceLinksForState;
  const { links } = await resolveLinks({
    state,
    canal: INSTAGRAM_DM_CANAL,
    itemIds,
    statePath,
    log,
  });
  return itemIds.map((itemId) => {
    const record = state.posted[itemId];
    const chain = record ? subIdsForPosted(INSTAGRAM_DM_CANAL, record).join('|') : '';
    const url = links.get(itemId) ?? null;
    if (!record) {
      log(`[instagram-links] ${itemId}: item fora do posted — nada gerado.`);
    } else if (url) {
      log(`[instagram-links] ${itemId} | ${chain} | ${url}`);
    } else {
      log(`[instagram-links] ${itemId} | ${chain} | FALHOU (sem link — tenta de novo na próxima execução)`);
    }
    return { itemId, chain, url };
  });
}

export interface InstagramLinksOptions {
  itemIds?: string[];
  statePath?: string;
}

export function parseInstagramLinksArgs(argv: string[]): InstagramLinksOptions {
  const opts: InstagramLinksOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--items') {
      opts.itemIds = String(argv[++i] ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--state') opts.statePath = argv[++i];
  }
  if (opts.itemIds === undefined && process.env.INSTAGRAM_DM_ITEMS) {
    opts.itemIds = process.env.INSTAGRAM_DM_ITEMS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return opts;
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const opts = parseInstagramLinksArgs(process.argv.slice(2));
  const cfg = loadConfig();
  if (!hasShopeeCredentials(cfg)) {
    console.error(
      '[instagram-links] Bloqueado: SHOPEE_APP_ID/SHOPEE_APP_SECRET ausentes neste ambiente. Rode no workflow instagram-links (GitHub Secrets).',
    );
    process.exit(1);
  }
  generateInstagramDmLinks(opts)
    .then((results) => {
      const missing = results.filter((r) => !r.url);
      if (missing.length > 0) {
        console.error(
          `[instagram-links] ${missing.length} item(ns) sem link: ${missing.map((r) => r.itemId).join(', ')}`,
        );
        process.exit(1);
      }
      console.log(`[instagram-links] OK: ${results.length} link(s) de DM com a cadeia ${INSTAGRAM_DM_CANAL}.`);
    })
    .catch((err) => {
      console.error(`[instagram-links] Falhou: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
