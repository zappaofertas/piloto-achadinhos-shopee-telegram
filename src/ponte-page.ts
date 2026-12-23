/**
 * Ponte do novo funil Zappa (zappa/ponte/) — prova antes do compromisso.
 *
 * Diagnóstico 2026-12-14: campanha direta ao Telegram teve 59 cliques e
 * 0 entradas; quem clicava caía na prévia fria do canal ("2 inscritos",
 * nenhuma oferta visível). A ponte mostra as 5 melhores ofertas reais do
 * dia (postadas, com preço e desconto oficial) e UM botão grande de
 * entrar no grupo do WhatsApp, com Telegram secundário.
 *
 * Gerada a cada ciclo do piloto a partir do snapshot de `posted`.
 * Preço honesto: só preço + % oficial; nota/vendidos só com prova forte.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_STATE_PATH, loadState } from './state.js';
import { escapeHtml, formatBRL, formatCompactNumber, offerLink, truncate } from './templates.js';
import { postedOffersForPacks } from './whatsapp-page.js';
import { dedupeSimilarOffers, strongSocialProof } from './vitrine-page.js';
import { scoreBreakdown } from './scoring.js';
import type { Offer } from './types.js';

export const PONTE_PAGE_URL =
  'https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/ponte/';
export const DEFAULT_PONTE_OUT_DIR = 'zappa/ponte';
export const WHATSAPP_GROUP_URL = 'https://chat.whatsapp.com/DzDu0OBWP9JFYavammdHAk';
export const TELEGRAM_URL = 'https://t.me/zappaoficial';

/**
 * Caixa de som do anúncio FIXADA como 1º cartão (Fábio, 2026-12-15):
 * o anúncio promete a caixa de som R$ 99,99; quem clica tem que achá-la
 * na ponte, senão desiste. Os outros 4 são dinâmicos (melhores recentes).
 * A foto no snapshot posted é CDN temporário do Telegram (telesco.pe,
 * expirada); o override abaixo é a foto estável original da Shopee
 * (cf.shopee.com.br), recuperada do histórico do estado de 2026-12-10.
 */
export const PINNED_ITEM_IDS: string[] = ['19199870733'];
export const PINNED_IMAGE_OVERRIDES: Record<string, string> = {
  '19199870733': 'https://cf.shopee.com.br/file/br-11134207-820ma-mntlub0nek1tc4',
};

/** Foto estável p/ ponte: só CDN da Shopee. CDN temporário expira. */
export function hasStableImage(o: Offer): boolean {
  return /^https:\/\/cf\.shopee\.com\.br\//i.test(o.imageUrl || '');
}

/** Data (YYYY-MM-DD) em America/Sao_Paulo de um instante ISO. */
export function spDate(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
}

/**
 * Utilidade doméstica genérica: vende muito e tem desconto alto, mas não
 * é achadinho efeito uau — ninguém entra num grupo por saco de lixo.
 * Fora da vitrine da ponte (só entra se não houver alternativa).
 */
const GENERIC_TERMS = [
  'saco de lixo', 'lixeira', 'papel higienico', 'papel toalha', 'detergente',
  'sabao em po', 'amaciante', 'esponja', 'pano de chao', 'vassoura', 'rodo',
  'sacola plastica', 'refil', 'desinfetante', 'agua sanitaria', 'alvejante',
];

/** Termos extras de diferenciado/uau além dos WOW_TERMS do scoring. */
const WOW_EXTRA_TERMS = [
  'eletrico', 'eletrica', 'eletronico', 'bluetooth', 'digital', 'smart',
  'sensor', 'acrilico', 'transparente', 'ergonomico',
  'memory', 'infravermelho', '2 em 1', 'portatil', 'recarregavel',
  'magnetico', 'magsafe', 'automatico', 'massageador', 'organizador', 'dobravel',
  'giratorio', 'adesivo', 'sem fio', 'multifuncional', 'inteligente',
  'mini', 'led', 'usb', '3 em 1', '7 em 1',
];

/**
 * Produtos-gadget de desejo imediato: foto/demonstração chamativa, efeito
 * uau na primeira tela da ponte. Bônus forte (pedido do Fábio 2026-12-14:
 * "produtos mais apelativos" — faixas de cabelo e garrafa são fracas).
 */
const APPEAL_TERMS: Array<[string, number]> = [
  ['smartwatch', 45], ['relogio inteligente', 45], ['liquidificador portatil', 40],
  ['mixer eletrico', 40], ['batedor', 25], ['capa magsafe', 35], ['magsafe', 30],
  ['fone', 30], ['caixa de som', 35], ['massageador', 65], ['led', 20],
  ['air fryer', 30], ['marca-texto', 15], ['estojo', 10],
  ['compressor', 85], ['carregador portatil', 35], ['inducao', 30],
  ['lixeira inteligente', 75], ['caneca misturadora', 55],
  ['ventilador luminaria', 60], ['lanterna', 25], ['lampada de emergencia', 25],
  ['aparador', 30], ['barbear', 25],
];

/**
 * Item fraco/commodity para vitrine de anúncio: vende, mas não gera desejo
 * imediato nem foto chamativa. Penalidade pesada no top 3 da ponte.
 */
const WEAK_TERMS = [
  'faixa de cabelo', 'faixas de cabelo', 'lacos de cabelo', 'elastico de cabelo',
  'elasticos macios', 'scrunchie', 'garrafa termica', 'oleo', 'oleos',
  'hidratacao', 'antifrizz', 'melatonina', 'creatina', 'whey', 'suplemento',
  'travesseiro', 'magnesio', 'bcaa', 'termogenico', 'mascara de dormir',
  'tapa olho', 'saco de lixo', 'lampada de emergencia', 'lanterna led',
];

function normalizeTitle(title: string): string {
  return title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function isGenericUtility(o: Offer): boolean {
  const title = normalizeTitle(o.title);
  if (title.includes('lixeira inteligente') || title.includes('sensor')) return false;
  return GENERIC_TERMS.some((t) => title.includes(t));
}

export function isWeakAppeal(o: Offer): boolean {
  const title = normalizeTitle(o.title);
  return WEAK_TERMS.some((t) => title.includes(t));
}

/**
 * Ranking da ponte — apelo máximo de desejo imediato: gadget diferenciado
 * e desconto forte dominam; vendas contam com teto baixo (commodity com
 * 40 mil vendas não vence achadinho uau); ticket de impulso premia,
 * ticket alto e item fraco penalizam pesado.
 */
export function dayRank(o: Offer, now = new Date()): number {
  const title = normalizeTitle(o.title);
  const wowHits = new Set(WOW_EXTRA_TERMS.filter((t) => title.includes(t))).size;
  const appeal = Math.max(0, ...APPEAL_TERMS.filter(([t]) => title.includes(t)).map(([, v]) => v));
  const ticket = o.price <= 30 ? 20 : o.price <= 60 ? 15 : o.price <= 80 ? 0
    : o.price > 120 ? -90 : -50;
  const ageH = o.postedAt ? (now.getTime() - Date.parse(o.postedAt)) / 3_600_000 : 999;
  const recency = ageH <= 12 ? 28 : ageH <= 24 ? 20 : ageH <= 48 ? 8 : 0;
  return Math.min(o.discountPct, 70)
    + Math.log10(Math.max(o.sold, 0) + 1) * 8
    + o.rating * 4
    + scoreBreakdown(o).total * 0.5
    + Math.min(wowHits, 3) * 10
    + appeal
    + ticket
    + recency
    - (isWeakAppeal(o) ? 90 : 0)
    - (isGenericUtility(o) ? 90 : 0);
}

/**
 * As 5 ofertas mais apelativas entre as postadas recentes (últimas 120h —
 * o dia sozinho pode só ter item fraco), sem similares, sem utilidade
 * genérica/item fraco, categorias variadas. Fallback amplia a janela.
 */
export function topOffersOfDay(offers: Offer[], now = new Date(), limit = 5): Offer[] {
  const byId = new Map(offers.map((o) => [String(o.itemId), o]));
  const pinned = PINNED_ITEM_IDS.map((id) => byId.get(id))
    .filter((o): o is Offer => !!o)
    .map((o) => PINNED_IMAGE_OVERRIDES[String(o.itemId)]
      ? { ...o, imageUrl: PINNED_IMAGE_OVERRIDES[String(o.itemId)] }
      : o)
    .filter((o) => hasStableImage(o));
  if (pinned.length >= limit) return pinned.slice(0, limit);
  const deduped = dedupeSimilarOffers(offers.filter((o) => hasStableImage(o) && !PINNED_ITEM_IDS.includes(String(o.itemId))));
  const ranked = (list: Offer[]) => [...list].sort((a, b) => dayRank(b, now) - dayRank(a, now));
  const recent = ranked(deduped.filter((o) => {
    if (!o.postedAt || isGenericUtility(o) || isWeakAppeal(o) || o.price > 120) return false;
    const ageH = (now.getTime() - Date.parse(o.postedAt)) / 3_600_000;
    return ageH >= -1 && ageH <= 120;
  }));
  const picked: Offer[] = [...pinned];
  // Família de uso: caneca misturadora + mixer são o mesmo desejo; um só.
  const family = (o: Offer): string => {
    const t = normalizeTitle(o.title);
    if (/mixer|misturador|batedor/.test(t)) return 'mixer';
    if (/carregador|cabo.*usb|powerbank/.test(t)) return 'carga';
    if (/lampada|lanterna|luminaria/.test(t)) return 'luz';
    if (/massageador/.test(t)) return 'massagem';
    return String(o.itemId);
  };
  for (const o of recent) {
    if (picked.length >= limit) break;
    if (picked.some((p) => p.itemId === o.itemId || family(p) === family(o))) continue;
    picked.push(o);
  }
  if (picked.length < limit) {
    // Até 5, nunca forçado: sem alternativa boa, mostra menos em vez de
    // preencher com commodity/item fraco/ticket alto (2026-12-15).
    const rest = ranked(deduped.filter((o) => !isGenericUtility(o) && !isWeakAppeal(o) && o.price <= 120));
    for (const o of rest) {
      if (picked.length >= limit) break;
      if (!picked.some((p) => p.itemId === o.itemId || family(p) === family(o))) picked.push(o);
    }
  }
  return picked;
}

export function renderPontePage(offers: Offer[], opts: { generatedAt?: string } = {}): string {
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  const top = topOffersOfDay(offers, new Date(generatedAt), 1);
  const checkedDay = new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit'}).format(new Date(generatedAt));
  const cards = top.length === 0
    ? '<p class="empty">Ofertas novas chegando — entra no grupo e recebe primeiro.</p>'
    : top.map((offer) => {
        const title = escapeHtml('Caixa de som do anúncio');
        const base = offerLink(offer);
        const link = /^https?:\/\//i.test(base)
          ? `${base}${base.includes('?') ? '&' : '?'}utm_source=ponte&utm_medium=funil`
          : '';
        const discount = offer.discountPct > 0
          ? `<span class="off">−${offer.discountPct}% (desconto oficial Shopee) · conferido em ${checkedDay}</span>` : '';
        const social = strongSocialProof(offer)
          ? `<p class="social">⭐ ${offer.rating.toFixed(1).replace('.', ',')} · ${formatCompactNumber(offer.sold)} vendidos</p>` : '';
        const img = hasStableImage(offer)
          ? `<img src="${escapeHtml(offer.imageUrl)}" alt="Foto do produto" loading="eager" fetchpriority="high" onerror="this.outerHTML='&lt;div class=noimg&gt;⚡&lt;/div&gt;'">`
          : '<div class="noimg">⚡</div>';
        const inner = `${img}<div class="info"><h2>${title}</h2><p class="price">${formatBRL(offer.price)} ${discount}</p>${social}</div>`;
        // Cartão é PROVA, não saída: link para a Shopee vazava o clique
        // antes do botão do grupo (87 views, 0 entradas, 2026-12-15).
        return `<article class="card">${inner}</article>`;
      }).join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Zappa — Achadinhos da Shopee conferidos todo dia</title>
<meta name="description" content="Grupo grátis no WhatsApp com achadinhos da Shopee conferidos todo dia. Sem cadastro, sem pagar.">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Zappa">
<meta property="og:title" content="Zappa — grupo grátis de achadinhos da Shopee">
<meta property="og:description" content="Ofertas conferidas todo dia no WhatsApp. Grátis, só admins postam, sem spam.">
<meta property="og:url" content="https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/ponte/">
<meta property="og:image" content="https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/og-zappa.jpg?v=1">
<meta property="og:image:secure_url" content="https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/og-zappa.jpg?v=1">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Zappa — grupo grátis de achadinhos da Shopee">
<meta name="twitter:description" content="Ofertas conferidas todo dia no WhatsApp. Grátis, só admins postam, sem spam.">
<meta name="twitter:image" content="https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/og-zappa.jpg?v=1">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html,body{height:100%;overflow:hidden} body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #FDDA02; color: #111; }
  .wrap { max-width: 560px; height:100dvh; margin:0 auto; padding:18px 16px; display:flex; flex-direction:column; justify-content:center; }
  .topo { display: flex; align-items: center; gap: 10px; }
  .logo { width: 46px; height: auto; display: block; flex: none; }
  .brand { font-size: 13px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
  .brand small { display: block; color: #333; font-size: 12px; font-weight: 700; letter-spacing: 0; text-transform: none; margin-top: 2px; }
  h1 { font-size: 30px; line-height: 1.15; font-weight: 900; margin: 14px 0 6px; }
  .sub { font-size: 15px; line-height: 1.4; font-weight: 600; margin-bottom: 12px; }
  .seals { text-align: center; background: #111; color: #FDDA02; font-size: 12.5px; font-weight: 800; padding: 8px; border-radius: 999px; margin-bottom: 16px; }
  .grid-title { font-size: 16px; font-weight: 900; margin-bottom: 10px; }
  .card { display: flex; gap: 14px; min-height: 118px; background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,.18); margin-bottom: 12px; text-decoration: none; color: #111; }
  .card img, .noimg { width: 118px; height: 118px; object-fit: cover; flex: none; background: #f3f4f6; }
  .noimg { display: flex; align-items: center; justify-content: center; color: #666; font-weight: 700; }
  .info { padding: 10px 12px 10px 0; display: flex; flex-direction: column; gap: 6px; justify-content: center; }
  .info h2 { font-size: 14.5px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .price { font-size: 20px; font-weight: 900; }
  .off { display: block; font-size: 12px; font-weight: 800; color: #0a7a42; margin-top: 2px; }
  .social { font-size: 13px; font-weight: 600; color: #444; }
  .empty { background: #fff; border-radius: 16px; padding: 24px 18px; font-size: 16px; text-align: center; margin-bottom: 12px; }
  .cta-main { display: block; text-align: center; background: #128C4B; color: #fff; font-weight: 900; font-size: 19px; text-decoration: none; padding: 17px 12px; border-radius: 999px; border: 2px solid #111; box-shadow: 0 4px 0 #111; margin: 18px 0 8px; }
  .micro { text-align: center; font-size: 13px; font-weight: 700; color: #333; margin-bottom: 14px; }
  .cta-top { margin: 4px 0 8px; }
  
  
  .cta-telegram { display: block; text-align: center; color: #444; font-weight: 600; font-size: 13px; padding: 6px; }
  footer { font-size: 12.5px; line-height: 1.6; color: #333; text-align: center; border-top: 1px solid rgba(0,0,0,.2); padding-top: 14px; margin-top: 18px; }
</style>
</head>
<body>
<script>
window.__ponteGeneratedAt = ${JSON.stringify(generatedAt)};
(function () {
  var gen = Date.parse(window.__ponteGeneratedAt || '');
  if (gen && (Date.now() - gen) / 60000 > 10 && !/[?&]r=/.test(location.search)) {
    location.replace(location.pathname + '?r=' + Date.now());
  }
})();
</script>
<div class="wrap">
  <div class="topo">
    <img class="logo" src="../logo-zappa.webp?v=3" alt="Zappa — etiqueta preta com raio amarelo">
    <div class="brand">Zappa — Ofertas Shopee<small>⚡ Achou. Conferiu. Zappa.</small></div>
  </div>
  <h1>Grupo grátis de achadinhos da Shopee no WhatsApp</h1>
  <p class="sub">Recebe achadinhos conferidos todo dia, com link de compra — antes de acabar. Sem cadastro e sem pagar nada.</p>
${cards}
  <a class="cta-main" href="${WHATSAPP_GROUP_URL}">Entrar no grupo grátis no WhatsApp</a>
  <p class="micro">sem cadastro · só admins postam · sem spam · sai quando quiser</p>
</div>
</body>
</html>`;
}

export async function generatePontePage(
  opts: { statePath?: string; outDir?: string; now?: Date } = {},
): Promise<{ offers: number; pagePath: string }> {
  const state = loadState(opts.statePath ?? DEFAULT_STATE_PATH);
  const offers = postedOffersForPacks(state, 500);
  const now = opts.now ?? new Date();
  const html = renderPontePage(offers, { generatedAt: now.toISOString() });
  const outDir = resolve(opts.outDir ?? DEFAULT_PONTE_OUT_DIR);
  mkdirSync(outDir, { recursive: true });
  const pagePath = join(outDir, 'index.html');
  writeFileSync(pagePath, html, 'utf-8');
  return { offers: topOffersOfDay(offers, now).length, pagePath };
}

export async function main(): Promise<number> {
  try {
    const result = await generatePontePage({ statePath: process.env.STATE_PATH, outDir: process.env.PONTE_OUT_DIR });
    console.log(`[ponte] página gerada: ${result.offers} oferta(s) → ${result.pagePath}`);
    return 0;
  } catch (err) {
    console.error('[ponte] falhou:', err);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
