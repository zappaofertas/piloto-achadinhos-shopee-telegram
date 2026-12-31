/**
 * Links por superfície com a cadeia de Sub IDs (auditoria 2026-12-30;
 * cadeia ÚNICA do sistema clone desde 2026-12-31 — ver chain.ts).
 *
 * Problema original: o Sub ID é gravado no link curto NO MOMENTO da
 * geração (API generateShortLink da Shopee). As superfícies
 * reaproveitavam o link do post do Telegram — cliques nelas ou não
 * tinham cadeia (posts anteriores a 2026-12-21) ou eram creditados ao
 * canal errado (telegram). Resultado medido: 85 cliques reais em
 * 90 dias, 0 com Sub ID; calibração do Radar zerada.
 *
 * Desenho atual (migração 2026-12-31): a cadeia é única
 * (`fabio|canal|produto|cliquepremiado`) e o link que manda é o do
 * PRODUTO. Vitrine e pacotes NÃO geram mais link próprio de
 * superfície: o cartão usa o link marcado do próprio produto (o
 * shortUrl do post) + o UTM de analytics da superfície (regra geral
 * que nasceu como exceção do clareador em data/vitrine-extra.json).
 * Quem continua gerando link por superfície neste módulo é o
 * Instagram (DMs do ManyChat, canal `instagram` — src/instagram-links.ts):
 * a DM é superfície própria, com cadeia `fabio|instagram|produto|cliquepremiado`,
 * uma única vez por produto, guardada em cache próprio
 * (data/surface-links.json — arquivo separado do state.json para não
 * disputar escrita com o ciclo do piloto; quem commita é o workflow
 * instagram-links).
 *
 * Sem credenciais Shopee ou com qualquer falha da API, a resolução
 * devolve o que houver em cache — a DM cai no link do post e nada
 * quebra por causa de link de superfície.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { hasShopeeCredentials, loadConfig } from './config.js';
import { ShopeeClient } from './shopee.js';
import { subIdsForPosted } from './chain.js';
import type { PilotState, PostedRecord } from './types.js';

/**
 * Versão do cache. v2 = migração 2026-12-31: links gravados na v1
 * carregam a cadeia LEGADA (zappa|canal|mecanismo|fonte) e NÃO podem
 * mais ser servidos como link de DM/superfície — o load descarta o
 * cache de versão diferente e a geração recomeça na cadeia única.
 */
export const SURFACE_LINKS_VERSION = 2;
/** Caminho padrão do cache (mesma convenção do state: relativo à raiz do repo). */
export const DEFAULT_SURFACE_LINKS_PATH = resolve('data/surface-links.json');
/**
 * Teto de links NOVOS gerados por execução de página/superfície. O
 * backlog histórico (~170 produtos × 2 superfícies) se resolve em
 * poucas horas de ciclos de 15 min sem martelar a API; posts novos
 * entram na frente (ordem: mais novo primeiro).
 */
export const SURFACE_LINK_MAX_NEW_PER_RUN = 30;

export interface SurfaceLinkCache {
  version: number;
  /** itemId → canal → link curto com a cadeia daquela superfície. */
  links: Record<string, Partial<Record<string, string>>>;
}

export function emptySurfaceLinkCache(): SurfaceLinkCache {
  return { version: SURFACE_LINKS_VERSION, links: {} };
}

/**
 * Lê o cache; arquivo ausente/corrompido vira cache vazio (nunca
 * lança). Cache de VERSÃO diferente da atual também é descartado:
 * os links dele foram gerados com outra cadeia (v1 = legada zappa|…)
 * e servi-los manteria a marcação antiga viva nas DMs.
 */
export function loadSurfaceLinkCache(path: string = DEFAULT_SURFACE_LINKS_PATH): SurfaceLinkCache {
  try {
    if (!existsSync(path)) return emptySurfaceLinkCache();
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf-8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as SurfaceLinkCache).version === SURFACE_LINKS_VERSION &&
      typeof (parsed as SurfaceLinkCache).links === 'object' &&
      (parsed as SurfaceLinkCache).links !== null
    ) {
      return { version: SURFACE_LINKS_VERSION, links: (parsed as SurfaceLinkCache).links };
    }
  } catch { /* cache ilegível: recomeça vazio */ }
  return emptySurfaceLinkCache();
}

export function saveSurfaceLinkCache(cache: SurfaceLinkCache, path: string = DEFAULT_SURFACE_LINKS_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(cache, null, 2)}\n`, 'utf-8');
}

export interface SurfaceLinkTarget {
  itemId: string;
  record: PostedRecord;
}

export interface ResolveSurfaceLinksResult {
  /** itemId → link curto da superfície (só onde há cache ou geração nova). */
  links: Map<string, string>;
  /** Quantos links novos foram gerados nesta resolução. */
  generated: number;
  /**
   * Quantas gerações voltaram sem link novo (a API do encurtador
   * devolve a própria origem em qualquer erro — generateShortLink
   * engole a exceção). Ficam fora do cache e tentam no próximo ciclo.
   */
  failed: number;
  /** True se o cache mudou (algo novo foi gravado). */
  changed: boolean;
}

/**
 * Resolve os links de uma superfície para os alvos dados (posts do
 * estado). Ordem de trabalho: mais novo primeiro. `generate` é
 * injetável (testes); em produção é o generateShortLink do cliente.
 * Falha de geração num item = sem link de superfície para ele (a
 * página usa o link do post) e NADA é gravado no cache — tenta de
 * novo no próximo ciclo.
 */
export async function resolveSurfaceLinks(opts: {
  targets: SurfaceLinkTarget[];
  canal: string;
  cache: SurfaceLinkCache;
  generate?: (originUrl: string, subIds: string[]) => Promise<string>;
  maxNew?: number;
  log?: (msg: string) => void;
}): Promise<ResolveSurfaceLinksResult> {
  const log = opts.log ?? (() => {});
  const maxNew = opts.maxNew ?? SURFACE_LINK_MAX_NEW_PER_RUN;
  const links = new Map<string, string>();
  let generated = 0;
  let failed = 0;
  let changed = false;
  // Teto de TENTATIVAS por ciclo (sucessos + falhas): numa janela de
  // erro da API, não martela a API com todos os itens — o que faltar
  // tenta no próximo ciclo.
  const maxAttempts = maxNew * 2;
  const ordered = [...opts.targets].sort((a, b) => b.record.postedAt.localeCompare(a.record.postedAt));
  for (const { itemId, record } of ordered) {
    const cached = opts.cache.links[itemId]?.[opts.canal];
    if (cached) {
      links.set(itemId, cached);
      continue;
    }
    if (!opts.generate || generated >= maxNew || generated + failed >= maxAttempts) continue;
    const origin = record.affiliateUrl ?? record.shortUrl ?? '';
    if (!/^https?:\/\//i.test(origin)) continue;
    try {
      const url = await opts.generate(origin, subIdsForPosted(opts.canal, record));
      if (url && /^https?:\/\//i.test(url) && url !== origin) {
        (opts.cache.links[itemId] ??= {})[opts.canal] = url;
        links.set(itemId, url);
        generated++;
        changed = true;
      } else {
        // Encurtador devolveu a própria origem = erro engolido na API
        // (janela de erro transitório da Shopee é comum). Não grava
        // nada: o próximo ciclo tenta de novo.
        failed++;
      }
    } catch (err) {
      failed++;
      // Só as 3 primeiras falhas ganham linha própria (o erro costuma
      // ser o mesmo para todas); o resumo final traz o total.
      if (failed <= 3) {
        log(`[surface-links] geração falhou (${opts.canal}/${itemId}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return { links, generated, failed, changed };
}

export interface SurfaceLinksForStateResult extends ResolveSurfaceLinksResult {
  /** Canal resolvido (para log/relatório). */
  canal: string;
}

/**
 * Atalho usado pelos geradores de página: carrega config/credenciais
 * do ambiente, resolve os links da superfície para os itens exibidos
 * e persiste o cache se algo novo foi gerado. Best-effort total: sem
 * credenciais devolve só o cache existente; qualquer erro devolve
 * mapa vazio/parcial — a página segue com o link do post.
 */
export async function surfaceLinksForState(opts: {
  state: PilotState;
  canal: string;
  itemIds: string[];
  cachePath?: string;
  /** Sem cachePath, o cache mora ao lado do state (data/surface-links.json). */
  statePath?: string;
  client?: Pick<ShopeeClient, 'generateShortLink'> &
    Partial<Pick<ShopeeClient, 'generateShortLinkStrict'>>;
  maxNew?: number;
  log?: (msg: string) => void;
}): Promise<SurfaceLinksForStateResult> {
  const log = opts.log ?? (() => {});
  const cachePath =
    opts.cachePath ??
    (opts.statePath ? join(dirname(resolve(opts.statePath)), 'surface-links.json') : DEFAULT_SURFACE_LINKS_PATH);
  const cache = loadSurfaceLinkCache(cachePath);
  const targets: SurfaceLinkTarget[] = [];
  for (const itemId of opts.itemIds) {
    const record = opts.state.posted[itemId];
    if (record) targets.push({ itemId, record });
  }
  let generate: ((originUrl: string, subIds: string[]) => Promise<string>) | undefined;
  try {
    // `client` presente na chamada (mesmo undefined) = decisão do
    // chamador: não cria cliente real. Ausente = tenta o do ambiente.
    const client =
      'client' in opts
        ? opts.client
        : (() => {
            const cfg = loadConfig();
            return hasShopeeCredentials(cfg) ? new ShopeeClient(cfg) : undefined;
          })();
    if (client) {
      generate =
        typeof client.generateShortLinkStrict === 'function'
          ? (originUrl, subIds) => client.generateShortLinkStrict!(originUrl, subIds)
          : (originUrl, subIds) => client.generateShortLink(originUrl, '', subIds);
    }
  } catch (err) {
    log(`[surface-links] cliente indisponível (${opts.canal}): ${err instanceof Error ? err.message : String(err)}`);
  }
  const result = await resolveSurfaceLinks({
    targets,
    canal: opts.canal,
    cache,
    generate,
    maxNew: opts.maxNew,
    log,
  });
  if (result.changed) {
    try {
      saveSurfaceLinkCache(cache, cachePath);
    } catch (err) {
      log(`[surface-links] não consegui salvar o cache: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (result.generated > 0) {
    log(`[surface-links] ${opts.canal}: ${result.generated} link(s) novo(s) com a cadeia fabio|${opts.canal}|…|cliquepremiado`);
  }
  if (result.failed > 0) {
    log(`[surface-links] ${opts.canal}: ${result.failed} geração(ões) sem link novo (API devolveu a origem) — tentam de novo no próximo ciclo.`);
  }
  return { ...result, canal: opts.canal };
}

/**
 * Aplica os links de superfície sobre ofertas reconstruídas do estado
 * (quem consome usa `affiliateUrl` como base do link final). Só troca
 * onde há link resolvido; o resto fica com o link do post. Devolve
 * quantas ofertas foram trocadas. Desde a migração 2026-12-31 as
 * páginas (vitrine/pacotes) não usam mais esta troca — o cartão delas
 * é o link do próprio produto; a função segue disponível para
 * consumidores de superfície (ex.: Instagram).
 */
export function applySurfaceLinks<T extends { itemId: string; affiliateUrl: string; shortUrl?: string }>(
  offers: T[],
  links: ReadonlyMap<string, string>,
): number {
  let applied = 0;
  for (const offer of offers) {
    const url = links.get(offer.itemId);
    if (url) {
      offer.affiliateUrl = url;
      // shortUrl tem precedência no offerLink(): limpa para a
      // superfície mandar no link final.
      if (offer.shortUrl) offer.shortUrl = '';
      applied++;
    }
  }
  return applied;
}
