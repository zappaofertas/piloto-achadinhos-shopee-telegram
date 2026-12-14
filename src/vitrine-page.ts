/**
 * Vitrine/lojinha da Zappa (zappa/vitrine/) — todos os produtos já
 * postados, como mini-loja pública para a bio do Instagram e landings.
 *
 * Gerada a cada ciclo do piloto (mesmo fluxo best-effort da página de
 * pacotes) a partir do snapshot de `posted` em data/state.json: grade
 * com foto, título, preço, % off oficial da Shopee, nota/vendidos só
 * quando a prova social é forte (≥4,9 e ≥1.000 vendidos, como no
 * Telegram), sem produtos quase iguais repetidos e botão "Ver na
 * Shopee" com link de afiliado + UTM
 * utm_source=instagram&utm_medium=vitrine. Busca por texto e filtro
 * por categoria no próprio navegador (sem servidor).
 *
 * Preço honesto: só preço + % oficial; nunca de/por inventado (a API
 * não devolve preço de lista). O preço é o do momento da postagem e a
 * página avisa que pode mudar na loja.
 *
 * Uso: npm run vitrine-page
 * Variáveis: STATE_PATH (padrão data/state.json), VITRINE_OUT_DIR
 * (padrão zappa/vitrine). Nunca escreve em data/state.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_STATE_PATH, loadState } from './state.js';
import { escapeHtml, formatBRL, formatCompactNumber, offerLink, truncate } from './templates.js';
import { postedOffersForPacks } from './whatsapp-page.js';
import { normalizeTitle } from './dedup.js';
import type { Offer } from './types.js';

export const VITRINE_PAGE_URL =
  'https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/vitrine/';
export const DEFAULT_VITRINE_OUT_DIR = 'zappa/vitrine';
/** Todos os postados com snapshot; teto alto só evita página infinita. */
export const VITRINE_LIMIT = 500;

/** Link de afiliado com UTM da vitrine ('' sem link http válido). */
export function vitrineLink(offer: Offer): string {
  const base = offerLink(offer);
  if (!/^https?:\/\//i.test(base)) return '';
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}utm_source=instagram&utm_medium=vitrine`;
}

/**
 * Prova social só quando é forte (mesma regra do Telegram, decisão de
 * Fábio 2026-12-11, cobrada na vitrine em 2026-12-14): nota ≥ 4,9 E
 * ≥ 1.000 vendidos. Abaixo disso, nota e vendidos NÃO aparecem no cartão
 * — nota fraca na vitrine derruba a confiança em vez de ajudar.
 */
export function strongSocialProof(offer: Offer): boolean {
  return offer.rating >= 4.9 && offer.sold >= 1000;
}

/**
 * Similaridade de títulos por sobreposição (intersection / menor conjunto).
 * Jaccard subestima quando um título é a versão longa do outro — foi o
 * caso dos dois "Organizador Bolsas Acrílico…" lado a lado na vitrine
 * (Jaccard ~0,54, sobreposição 1,0). Produtos diferentes do mesmo tipo
 * (air fryer Britânia × Philco) ficam em ~0,2 e coexistem.
 */
export function titleOverlap(a: string, b: string): number {
  const setA = new Set(normalizeTitle(a));
  const setB = new Set(normalizeTitle(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const t of setA) if (setB.has(t)) shared++;
  if (shared < 3) return 0;
  return shared / Math.min(setA.size, setB.size);
}

export const VITRINE_DEDUP_OVERLAP = 0.6;

/** Ranking para escolher qual dos similares fica (score; snapshot sem score cai p/ nota/vendidos/desconto/preço). */
function offerRank(offer: Offer): number[] {
  return [offer.score, offer.rating, offer.sold, offer.discountPct, -offer.price];
}

function isBetter(a: Offer, b: Offer): boolean {
  const ra = offerRank(a);
  const rb = offerRank(b);
  for (let i = 0; i < ra.length; i++) {
    if (ra[i] !== rb[i]) return ra[i] > rb[i];
  }
  return false;
}

/**
 * Dedup de produtos muito similares na vitrine (regra de Fábio,
 * 2026-12-14: nunca dois quase iguais lado a lado). Mantém o de melhor
 * score/ranking, na posição da primeira ocorrência.
 */
export function dedupeSimilarOffers(offers: Offer[]): Offer[] {
  const kept: Offer[] = [];
  for (const offer of offers) {
    const idx = kept.findIndex(
      (k) => titleOverlap(k.title, offer.title) >= VITRINE_DEDUP_OVERLAP,
    );
    if (idx === -1) {
      kept.push(offer);
    } else if (isBetter(offer, kept[idx])) {
      kept[idx] = offer;
    }
  }
  return kept;
}

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Renderiza a vitrine (HTML puro, função pura). */
export function renderVitrinePage(
  offers: Offer[],
  opts: { generatedAt?: string } = {},
): string {
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  offers = dedupeSimilarOffers(offers);
  const categories = [...new Set(offers.map((o) => o.category).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'pt-BR'),
  );
  const chips = [
    '<button type="button" class="chip active" data-cat="">Todas</button>',
    ...categories.map(
      (c) => `<button type="button" class="chip" data-cat="${escapeHtml(normalize(c))}">${escapeHtml(c)}</button>`,
    ),
  ].join('\n');

  const cards =
    offers.length === 0
      ? '<p class="empty">Nenhuma oferta ainda. Volte daqui a pouco — ofertas conferidas todo dia.</p>'
      : offers
          .map((offer) => {
            const title = escapeHtml(truncate(offer.title.replace(/\s+/g, ' ').trim(), 120));
            const link = vitrineLink(offer);
            const discount =
              offer.discountPct > 0 ? `<span class="off">−${offer.discountPct}%</span>` : '';
            const social = strongSocialProof(offer)
              ? `<p class="social">⭐ ${offer.rating.toFixed(1).replace('.', ',')} · ${formatCompactNumber(offer.sold)} vendidos</p>`
              : '';
            const img = /^https?:\/\//i.test(offer.imageUrl)
              ? `<img src="${escapeHtml(offer.imageUrl)}" alt="${title}" loading="lazy">`
              : '<div class="noimg">Sem foto</div>';
            const btn = link
              ? `<a class="buy" href="${escapeHtml(link)}" rel="noopener sponsored">Ver na Shopee</a>`
              : '';
            return `<article class="card" data-cat="${escapeHtml(normalize(offer.category ?? ''))}" data-search="${escapeHtml(normalize(`${offer.title} ${offer.category ?? ''}`))}">
${img}
<div class="info">
<h2>${title}</h2>
<p class="price">${formatBRL(offer.price)} ${discount}</p>
${social}
${btn}
</div>
</article>`;
          })
          .join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Zappa — Vitrine de ofertas Shopee com preço conferido</title>
<meta name="description" content="Todas as ofertas da Shopee já conferidas pela Zappa: preço, desconto oficial e link direto para a loja.">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #FDDA02; color: #111; }
  .wrap { max-width: 720px; margin: 0 auto; padding: 24px 16px 110px; }
  .logo { width: 120px; height: auto; display: block; margin: 0 auto 8px; }
  .brand { font-size: 14px; font-weight: 800; letter-spacing: .18em; text-transform: uppercase; text-align: center; }
  h1 { font-size: 36px; line-height: 1.08; font-weight: 900; margin: 18px 0 10px; text-align: center; }
  .sub { font-size: 16.5px; line-height: 1.45; font-weight: 600; text-align: center; margin-bottom: 18px; }
  .cta-telegram { display: flex; align-items: center; justify-content: center; gap: 10px; max-width: 460px; margin: 0 auto 10px; text-align: center; background: #229ED9; color: #fff; font-weight: 900; font-size: 20px; text-decoration: none; padding: 18px 20px; border-radius: 999px; border: 3px solid #111; box-shadow: 0 4px 0 #111; }
  .cta-telegram svg { width: 24px; height: 24px; flex: none; }
  .cta-whatsapp { display: flex; align-items: center; justify-content: center; gap: 9px; max-width: 460px; margin: 0 auto 18px; text-align: center; background: #25D366; color: #fff; font-weight: 800; font-size: 17px; text-decoration: none; padding: 14px 20px; border-radius: 999px; border: 2px solid #111; box-shadow: 0 3px 0 #111; }
  .cta-whatsapp svg { width: 20px; height: 20px; flex: none; }
  .cta-note { text-align: center; font-size: 13.5px; font-weight: 700; margin-bottom: 12px; }
  .seals { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-bottom: 22px; }
  .seal { background: #111; color: #FDDA02; font-size: 13px; font-weight: 800; padding: 7px 13px; border-radius: 999px; }
  .sticky-cta { position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; background: rgba(17,17,17,.96); padding: 10px 14px calc(10px + env(safe-area-inset-bottom)); transform: translateY(110%); visibility: hidden; transition: transform .25s ease, visibility .25s; }
  .sticky-cta.visible { transform: translateY(0); visibility: visible; }
  .sticky-cta a { display: block; max-width: 460px; margin: 0 auto; text-align: center; background: #229ED9; color: #fff; font-weight: 900; font-size: 17px; text-decoration: none; padding: 14px 18px; border-radius: 999px; }
  .search { width: 100%; border: 2px solid #111; border-radius: 999px; padding: 14px 18px; font-size: 16px; margin-bottom: 12px; background: #fff; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; justify-content: center; }
  .chip { border: 2px solid #111; background: #fff; color: #111; border-radius: 999px; padding: 7px 14px; font-size: 14px; font-weight: 800; cursor: pointer; text-transform: capitalize; }
  .chip.active { background: #111; color: #FDDA02; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (min-width: 640px) { .grid { grid-template-columns: 1fr 1fr 1fr; } }
  .card { background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,.18); display: flex; flex-direction: column; }
  .card img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; background: #f3f4f6; }
  .noimg { aspect-ratio: 1; display: flex; align-items: center; justify-content: center; color: #666; font-weight: 700; background: #f3f4f6; }
  .info { padding: 12px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
  .info h2 { font-size: 14.5px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .price { font-size: 19px; font-weight: 900; }
  .off { background: #111; color: #FDDA02; font-size: 12.5px; padding: 2px 7px; border-radius: 6px; vertical-align: 2px; }
  .social { font-size: 13px; font-weight: 600; color: #444; }
  .buy { margin-top: auto; display: block; text-align: center; background: #111; color: #FDDA02; font-weight: 900; font-size: 15.5px; text-decoration: none; padding: 12px; border-radius: 999px; }
  .empty, .none { background: #fff; border-radius: 16px; padding: 24px 18px; font-size: 16px; line-height: 1.5; text-align: center; grid-column: 1 / -1; }
  footer { font-size: 12.5px; line-height: 1.6; color: #333; text-align: center; border-top: 1px solid rgba(0,0,0,.2); padding-top: 16px; margin-top: 24px; }
  footer a { color: #111; }
</style>
</head>
<body>
<script>
window.__vitrineGeneratedAt = ${JSON.stringify(generatedAt)};
(function () {
  var gen = Date.parse(window.__vitrineGeneratedAt || '');
  if (!gen) return;
  if ((Date.now() - gen) / 60000 > 10 && !/[?&]r=/.test(location.search)) {
    location.replace(location.pathname + '?r=' + Date.now());
  }
})();
</script>
<div class="wrap">
  <img class="logo" src="../logo-zappa.webp?v=3" alt="Zappa — etiqueta preta com raio amarelo">
  <div class="brand">Zappa — Ofertas Shopee</div>
  <h1>Achadinhos da Shopee antes de acabar</h1>
  <p class="sub">A gente confere o preço antes de postar: desconto de verdade, sem desconto inventado. Corre que o preço pode mudar na loja.</p>
  <a class="cta-telegram" href="https://t.me/zappaoficial"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.4l-3.1 14.7c-.23 1.03-.85 1.28-1.72.8l-4.76-3.51-2.3 2.21c-.25.26-.47.47-.96.47l.35-4.97 9.05-8.18c.39-.35-.09-.54-.61-.19L6.66 12.6 1.85 11.1c-1.05-.33-1.07-1.05.22-1.55l18.8-7.25c.87-.32 1.63.2 1.35 1.55z"/></svg> Grupo de ofertas no Telegram</a>
  <p class="cta-note">grátis · direto no seu Telegram · sem spam</p>
  <a class="cta-whatsapp" href="https://chat.whatsapp.com/DzDu0OBWP9JFYavammdHAk"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M11.42 9.49c-.19-.09-1.1-.54-1.27-.61s-.29-.09-.42.1-.48.6-.59.73-.21.14-.4 0a5.13 5.13 0 0 1-1.49-.92 5.25 5.25 0 0 1-1-1.29c-.11-.18 0-.28.08-.38s.18-.21.28-.32a1.39 1.39 0 0 0 .18-.31.38.38 0 0 0 0-.33c0-.09-.42-1-.58-1.37s-.3-.32-.41-.32h-.4a.72.72 0 0 0-.5.23 2.1 2.1 0 0 0-.65 1.55A3.59 3.59 0 0 0 5 8.2 8.32 8.32 0 0 0 8.19 11c.44.19.78.3 1.05.39a2.53 2.53 0 0 0 1.17.07 1.93 1.93 0 0 0 1.26-.88 1.67 1.67 0 0 0 .11-.88c-.05-.07-.17-.12-.36-.21z"/><path d="M13.29 2.68A7.36 7.36 0 0 0 8 .5a7.44 7.44 0 0 0-6.41 11.15l-1 3.85 3.94-1a7.4 7.4 0 0 0 3.55.9H8a7.44 7.44 0 0 0 5.29-12.72zM8 14.12a6.12 6.12 0 0 1-3.15-.87l-.22-.13-2.34.61.62-2.28-.14-.23a6.18 6.18 0 0 1 9.6-7.65 6.12 6.12 0 0 1 1.81 4.37A6.19 6.19 0 0 1 8 14.12z"/></svg> Grupo de ofertas no WhatsApp</a>
  <div class="seals">
    <span class="seal">✓ Preço conferido</span>
    <span class="seal">✓ Desconto oficial Shopee</span>
    <span class="seal">✓ Grátis</span>
  </div>

  <input class="search" id="search" type="search" placeholder="Buscar produto…" aria-label="Buscar produto">
  <div class="chips" id="chips">
${chips}
  </div>

  <div class="grid" id="grid">
${cards}
  <p class="none" id="none" hidden>Nenhuma oferta encontrada. Tenta outro termo ou categoria.</p>
  </div>

  <footer>⚡ Achou. Conferiu. Zappa. · Ofertas novas todo dia no <a href="https://t.me/zappaoficial">Telegram @zappaoficial</a> e no <a href="https://www.instagram.com/zappa.ofertas/">Instagram @zappa.ofertas</a>.<br>
  O Zappa não vende produtos: os botões levam para a Shopee, onde a compra é feita. Preços e descontos são da Shopee e podem mudar sem aviso.</footer>
</div>
<div class="sticky-cta" id="sticky-cta"><a href="https://t.me/zappaoficial">⚡ Grupo de ofertas no Telegram</a></div>
<script>
(function () {
  var search = document.getElementById('search');
  var cards = Array.prototype.slice.call(document.querySelectorAll('.card'));
  var none = document.getElementById('none');
  var activeCat = '';
  function norm(s) {
    return (s || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
  }
  function apply() {
    var q = norm(search.value.trim());
    var visible = 0;
    cards.forEach(function (card) {
      var okCat = !activeCat || card.getAttribute('data-cat') === activeCat;
      var okSearch = !q || (card.getAttribute('data-search') || '').indexOf(q) >= 0;
      var show = okCat && okSearch;
      card.style.display = show ? '' : 'none';
      if (show) visible++;
    });
    none.hidden = visible !== 0;
  }
  search.addEventListener('input', apply);
  var sticky = document.getElementById('sticky-cta');
  function onScroll() {
    // Só depois de rolar: na primeira tela quem manda é o botão do hero.
    sticky.classList.toggle('visible', window.scrollY > window.innerHeight * 0.6);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  document.querySelectorAll('.chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      document.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('active'); });
      chip.classList.add('active');
      activeCat = chip.getAttribute('data-cat') || '';
      apply();
    });
  });
})();
</script>
</body>
</html>`;
}

export interface GenerateVitrineOptions {
  statePath?: string;
  outDir?: string;
  log?: (msg: string) => void;
  now?: Date;
}

export interface GenerateVitrineResult {
  offers: number;
  outDir: string;
  pagePath: string;
}

/** Gera zappa/vitrine/index.html das ofertas postadas (mais nova primeiro). */
export async function generateVitrinePage(
  opts: GenerateVitrineOptions = {},
): Promise<GenerateVitrineResult> {
  const statePath = opts.statePath ?? DEFAULT_STATE_PATH;
  const outDir = resolve(opts.outDir ?? DEFAULT_VITRINE_OUT_DIR);
  const state = loadState(statePath);
  const offers = dedupeSimilarOffers(postedOffersForPacks(state, VITRINE_LIMIT));
  const html = renderVitrinePage(offers, {
    generatedAt: (opts.now ?? new Date()).toISOString(),
  });
  mkdirSync(outDir, { recursive: true });
  const pagePath = join(outDir, 'index.html');
  writeFileSync(pagePath, html, 'utf-8');
  return { offers: offers.length, outDir, pagePath };
}

export async function main(): Promise<number> {
  try {
    const result = await generateVitrinePage({
      statePath: process.env.STATE_PATH,
      outDir: process.env.VITRINE_OUT_DIR,
      log: (m) => console.log(m),
    });
    console.log(`[vitrine] página gerada: ${result.offers} oferta(s) → ${result.pagePath}`);
    return 0;
  } catch (err) {
    console.error(`[vitrine] ERRO: ${err instanceof Error ? err.message : err}`);
    return 1;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isMain) {
  main().then((code) => process.exit(code));
}
