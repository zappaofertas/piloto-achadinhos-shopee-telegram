/**
 * Ponte do novo funil Zappa (zappa/ponte/) — prova antes do compromisso.
 *
 * Diagnóstico 2026-12-14: campanha direta ao Telegram teve 59 cliques e
 * 0 entradas; quem clicava caía na prévia fria do canal ("2 inscritos",
 * nenhuma oferta visível). A ponte mostra as 3 melhores ofertas reais do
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
import type { Offer } from './types.js';

export const PONTE_PAGE_URL =
  'https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/ponte/';
export const DEFAULT_PONTE_OUT_DIR = 'zappa/ponte';
export const WHATSAPP_GROUP_URL = 'https://chat.whatsapp.com/DzDu0OBWP9JFYavammdHAk';
export const TELEGRAM_URL = 'https://t.me/zappaoficial';

/** Data (YYYY-MM-DD) em America/Sao_Paulo de um instante ISO. */
export function spDate(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
}

/** Ranking das melhores do dia: desconto, vendidos, nota, ticket de impulso. */
function dayRank(o: Offer): number {
  return o.discountPct * 2 + Math.min(o.sold, 5000) / 100 + o.rating * 5 + (o.price <= 50 ? 10 : 0);
}

/**
 * As 3 melhores ofertas reais do dia (postadas hoje em SP, sem similares).
 * Se o dia ainda não tem 3, completa com as postadas mais recentes.
 */
export function topOffersOfDay(offers: Offer[], now = new Date(), limit = 3): Offer[] {
  const today = spDate(now.toISOString());
  const deduped = dedupeSimilarOffers(offers);
  const ofDay = deduped
    .filter((o) => o.postedAt && spDate(o.postedAt) === today)
    .sort((a, b) => dayRank(b) - dayRank(a));
  const picked = ofDay.slice(0, limit);
  if (picked.length < limit) {
    for (const o of deduped) {
      if (picked.length >= limit) break;
      if (!picked.some((p) => p.itemId === o.itemId)) picked.push(o);
    }
  }
  return picked;
}

export function renderPontePage(offers: Offer[], opts: { generatedAt?: string } = {}): string {
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  const top = topOffersOfDay(offers, new Date(generatedAt));
  const cards = top.length === 0
    ? '<p class="empty">Ofertas novas chegando — entra no grupo e recebe primeiro.</p>'
    : top.map((offer) => {
        const title = escapeHtml(truncate(offer.title.replace(/\s+/g, ' ').trim(), 90));
        const base = offerLink(offer);
        const link = /^https?:\/\//i.test(base)
          ? `${base}${base.includes('?') ? '&' : '?'}utm_source=ponte&utm_medium=funil`
          : '';
        const discount = offer.discountPct > 0
          ? `<span class="off">−${offer.discountPct}% (desconto oficial Shopee)</span>` : '';
        const social = strongSocialProof(offer)
          ? `<p class="social">⭐ ${offer.rating.toFixed(1).replace('.', ',')} · ${formatCompactNumber(offer.sold)} vendidos</p>` : '';
        const img = /^https?:\/\//i.test(offer.imageUrl)
          ? `<img src="${escapeHtml(offer.imageUrl)}" alt="${title}" loading="lazy">`
          : '<div class="noimg">Sem foto</div>';
        const inner = `${img}<div class="info"><h2>${title}</h2><p class="price">${formatBRL(offer.price)} ${discount}</p>${social}</div>`;
        return link
          ? `<a class="card" href="${escapeHtml(link)}" rel="noopener sponsored">${inner}</a>`
          : `<article class="card">${inner}</article>`;
      }).join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Zappa — Achadinhos da Shopee conferidos todo dia</title>
<meta name="description" content="As melhores ofertas da Shopee de hoje, com preço conferido. Entra grátis no grupo e recebe todo dia.">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #FDDA02; color: #111; }
  .wrap { max-width: 560px; margin: 0 auto; padding: 16px 14px 36px; }
  .topo { display: flex; align-items: center; gap: 10px; }
  .logo { width: 46px; height: auto; display: block; flex: none; }
  .brand { font-size: 13px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
  .brand small { display: block; color: #333; font-size: 12px; font-weight: 700; letter-spacing: 0; text-transform: none; margin-top: 2px; }
  h1 { font-size: 26px; line-height: 1.15; font-weight: 900; margin: 14px 0 6px; }
  .sub { font-size: 15px; line-height: 1.4; font-weight: 600; margin-bottom: 12px; }
  .seals { text-align: center; background: #111; color: #FDDA02; font-size: 12.5px; font-weight: 800; padding: 8px; border-radius: 999px; margin-bottom: 16px; }
  .grid-title { font-size: 16px; font-weight: 900; margin-bottom: 10px; }
  .card { display: flex; gap: 12px; background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,.18); margin-bottom: 12px; text-decoration: none; color: #111; }
  .card img, .noimg { width: 110px; height: 110px; object-fit: cover; flex: none; background: #f3f4f6; }
  .noimg { display: flex; align-items: center; justify-content: center; color: #666; font-weight: 700; }
  .info { padding: 12px 12px 12px 0; display: flex; flex-direction: column; gap: 6px; justify-content: center; }
  .info h2 { font-size: 14.5px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .price { font-size: 20px; font-weight: 900; }
  .off { display: block; font-size: 12px; font-weight: 800; color: #0a7a42; margin-top: 2px; }
  .social { font-size: 13px; font-weight: 600; color: #444; }
  .empty { background: #fff; border-radius: 16px; padding: 24px 18px; font-size: 16px; text-align: center; margin-bottom: 12px; }
  .cta-main { display: block; text-align: center; background: #25D366; color: #fff; font-weight: 900; font-size: 19px; text-decoration: none; padding: 17px 12px; border-radius: 999px; border: 2px solid #111; box-shadow: 0 4px 0 #111; margin: 18px 0 8px; }
  .micro { text-align: center; font-size: 13px; font-weight: 700; color: #333; margin-bottom: 14px; }
  .cta-telegram { display: block; text-align: center; color: #111; font-weight: 800; font-size: 15px; padding: 10px; }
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
  <h1>Achadinhos da Shopee conferidos todo dia</h1>
  <p class="sub">Olha as melhores de hoje — no grupo você recebe as próximas assim que saem, antes de acabar.</p>
  <div class="seals">✓ Preço conferido · ✓ Desconto oficial Shopee · ✓ Grátis</div>
  <div class="grid-title">🛒 Melhores ofertas de hoje</div>
${cards}
  <a class="cta-main" href="${WHATSAPP_GROUP_URL}">Entrar no grupo grátis</a>
  <p class="micro">grátis · direto no seu WhatsApp · sem spam</p>
  <a class="cta-telegram" href="${TELEGRAM_URL}">Prefere Telegram? Entra aqui →</a>
  <footer>O Zappa não vende produtos: os cartões levam para a Shopee, onde a compra é feita. Preços e descontos são da Shopee e podem mudar sem aviso.</footer>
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
