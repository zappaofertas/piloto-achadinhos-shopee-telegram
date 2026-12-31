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
 * Marcação (2026-12-30): o link do cartão é o link curto PRÓPRIO da
 * vitrine, gerado com a cadeia zappa|vitrine|mecanismo|fonte e
 * cacheado em data/surface-links.json (ver surface-links.ts); o UTM
 * acima segue como convenção de analytics. Sem link de superfície
 * resolvido, cai no link do post (comportamento antigo).
 *
 * Produtos EXTRAS (2026-12-31): data/vitrine-extra.json lista produtos
 * cuja cadeia de rastreio NÃO é a do robô (ex.: sistema clone Clique
 * Premiado do Fábio) e que precisam aparecer na vitrine — o destino
 * do link da bio — com o link PRÓPRIO. Eles entram no TOPO da grade,
 * NÃO passam pela curadoria de exibição nem pela marcação de
 * superfície (trocar a cadeia quebraria o rastreio de origem) e, se
 * houver registro postado do mesmo itemId, o extra SOBRESCREVE esse
 * registro só na exibição da vitrine (o state, o dedup e as outras
 * superfícies não são tocados). Arquivo ausente/inválido = sem
 * extras; a geração nunca quebra por causa dele. A foto de um extra
 * pode morar em zappa/vitrine/img-extra/ (URL pública do Pages no
 * campo imageUrl): o cache local de imagens baixa dela como de
 * qualquer outra.
 *
 * Preço honesto: só preço + % oficial; nunca de/por inventado (a API
 * não devolve preço de lista). O preço é o do momento da postagem e a
 * página avisa que pode mudar na loja.
 *
 * Uso: npm run vitrine-page
 * Variáveis: STATE_PATH (padrão data/state.json), VITRINE_OUT_DIR
 * (padrão zappa/vitrine), VITRINE_EXTRA_PATH (padrão:
 * vitrine-extra.json ao lado do state). Nunca escreve em data/state.json.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_STATE_PATH, loadState } from './state.js';
import { escapeHtml, formatBRL, formatCompactNumber, offerLink, truncate } from './templates.js';
import { downloadPackImages, postedOffersForPacks, sanitizeImageBase, type FetchLike } from './whatsapp-page.js';
import { applySurfaceLinks, surfaceLinksForState } from './surface-links.js';
import type { ShopeeClient } from './shopee.js';
import { normalizeTitle } from './dedup.js';
import type { Offer } from './types.js';

export const VITRINE_PAGE_URL =
  'https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/vitrine/';
export const DEFAULT_VITRINE_OUT_DIR = 'zappa/vitrine';
/** Todos os postados com snapshot; teto alto só evita página infinita. */
export const VITRINE_LIMIT = 500;

/** Nome do arquivo de produtos extras, ao lado do state (data/). */
export const VITRINE_EXTRA_FILENAME = 'vitrine-extra.json';

/** Entrada bruta de data/vitrine-extra.json (produto fora do robô). */
export interface VitrineExtraEntry {
  itemId?: unknown;
  title?: unknown;
  imageUrl?: unknown;
  price?: unknown;
  originalPrice?: unknown;
  discountPct?: unknown;
  rating?: unknown;
  sold?: unknown;
  category?: unknown;
  affiliateUrl?: unknown;
  postedAt?: unknown;
  [key: string]: unknown;
}

function extraNumber(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * Lê os produtos extras da vitrine (data/vitrine-extra.json).
 * Best-effort: arquivo ausente, JSON inválido ou entrada sem
 * itemId/título/link http/preço > 0 é ignorado — extra nunca quebra
 * a geração. O link NÃO é reescrito por ninguém: é a cadeia do
 * próprio produto (ex.: sistema clone), que o Fábio quer rastreando.
 */
export function loadVitrineExtras(extraPath: string): Offer[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(extraPath, 'utf-8'));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const offers: Offer[] = [];
  for (const raw of parsed as VitrineExtraEntry[]) {
    if (!raw || typeof raw !== 'object') continue;
    const itemId = typeof raw.itemId === 'string' ? raw.itemId.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const affiliateUrl = typeof raw.affiliateUrl === 'string' ? raw.affiliateUrl.trim() : '';
    const price = extraNumber(raw.price, 0);
    if (!itemId || !title || !/^https?:\/\//i.test(affiliateUrl) || price <= 0) continue;
    const postedAt =
      typeof raw.postedAt === 'string' && !Number.isNaN(Date.parse(raw.postedAt))
        ? raw.postedAt
        : '1970-01-01T00:00:00.000Z';
    const category = typeof raw.category === 'string' ? raw.category : '';
    offers.push({
      id: itemId,
      source: 'shopee',
      itemId,
      title,
      imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl : '',
      price,
      originalPrice: extraNumber(raw.originalPrice, price),
      discountPct: extraNumber(raw.discountPct, 0),
      rating: extraNumber(raw.rating, 0),
      sold: extraNumber(raw.sold, 0),
      commissionRate: 0,
      commission: 0,
      affiliateUrl,
      keyword: category,
      category,
      score: 0,
      firstSeenAt: postedAt,
      lastPrice: price,
      lastCheckedAt: postedAt,
      postedAt,
    });
  }
  return offers;
}

/**
 * Extras no topo da grade. Extra com itemId também postado SOBRESCREVE
 * o registro postado na exibição (some a duplicata): é o mecanismo
 * para preservar a cadeia própria do produto na vitrine — o registro
 * postado continua mandando no state, no Telegram e nas outras
 * superfícies. Respeita o teto da vitrine.
 */
export function mergeVitrineExtras(offers: Offer[], extras: Offer[]): Offer[] {
  if (extras.length === 0) return offers;
  const extraIds = new Set(extras.map((e) => e.itemId));
  const rest = offers.filter((o) => !extraIds.has(o.itemId));
  return [...extras, ...rest].slice(0, VITRINE_LIMIT);
}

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
  opts: { generatedAt?: string; localImages?: Set<string> } = {},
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
            const localName = [...(opts.localImages ?? [])].find((name) =>
              name.startsWith(`${sanitizeImageBase(offer.itemId, 0)}.`),
            );
            const imgSrc = localName
              ? `../pacotes/img/${localName}`
              : /^https?:\/\//i.test(offer.imageUrl)
                ? offer.imageUrl
                : '';
            const img = imgSrc
              ? `<img src="${escapeHtml(imgSrc)}" alt="${title}" loading="lazy" onerror="this.onerror=null;this.src='../logo-zappa.webp?v=3'">`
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
<meta property="og:type" content="website">
<meta property="og:site_name" content="Zappa">
<meta property="og:title" content="Zappa — Vitrine de ofertas Shopee">
<meta property="og:description" content="Ofertas da Shopee com preço conferido e link direto.">
<meta property="og:url" content="https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/vitrine/">
<meta property="og:image" content="https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/og-zappa.jpg?v=1">
<meta property="og:image:secure_url" content="https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/og-zappa.jpg?v=1">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Zappa — Vitrine de ofertas Shopee">
<meta name="twitter:description" content="Ofertas da Shopee com preço conferido e link direto.">
<meta name="twitter:image" content="https://zappaofertas.github.io/piloto-achadinhos-shopee-telegram/zappa/og-zappa.jpg?v=1">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #FDDA02; color: #111; }
  .wrap { max-width: 720px; margin: 0 auto; padding: 14px 14px 40px; }
  .topo { display: flex; align-items: center; gap: 10px; }
  .logo { width: 46px; height: auto; display: block; flex: none; }
  .brand { font-size: 13px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
  .brand small { display: block; color: #333; font-size: 12px; font-weight: 700; letter-spacing: 0; text-transform: none; margin-top: 2px; }
  h1 { font-size: 25px; line-height: 1.15; font-weight: 900; margin: 12px 0 6px; }
  .sub { font-size: 14.5px; line-height: 1.4; font-weight: 600; margin-bottom: 12px; }
  .cta-row { display: flex; gap: 8px; margin-bottom: 10px; }
  .cta-telegram { flex: 1; display: flex; align-items: center; justify-content: center; gap: 7px; text-align: center; background: #229ED9; color: #fff; font-weight: 900; font-size: 15px; line-height: 1.2; text-decoration: none; padding: 12px 8px; border-radius: 999px; border: 2px solid #111; box-shadow: 0 3px 0 #111; }
  .cta-telegram svg { width: 19px; height: 19px; flex: none; }
  .cta-whatsapp { flex: 1; display: flex; align-items: center; justify-content: center; gap: 7px; text-align: center; background: #25D366; color: #fff; font-weight: 800; font-size: 15px; line-height: 1.2; text-decoration: none; padding: 12px 8px; border-radius: 999px; border: 2px solid #111; box-shadow: 0 3px 0 #111; }
  .cta-whatsapp svg { width: 18px; height: 18px; flex: none; }
  .seals { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: center; background: #111; color: #FDDA02; font-size: 12px; font-weight: 800; padding: 7px 8px; border-radius: 999px; margin-bottom: 14px; }
  .grid-title { font-size: 16px; font-weight: 900; margin-bottom: 8px; }
  .search { width: 100%; border: 2px solid #111; border-radius: 999px; padding: 11px 16px; font-size: 16px; margin-bottom: 10px; background: #fff; }
  .chips { display: flex; flex-wrap: nowrap; overflow-x: auto; gap: 8px; margin-bottom: 14px; padding-bottom: 2px; scrollbar-width: none; }
  .chips::-webkit-scrollbar { display: none; }
  .chip { flex: none; border: 2px solid #111; background: #fff; color: #111; border-radius: 999px; padding: 6px 13px; font-size: 13.5px; font-weight: 800; cursor: pointer; text-transform: capitalize; }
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
  <div class="topo">
    <img class="logo" src="../logo-zappa.webp?v=3" alt="Zappa — etiqueta preta com raio amarelo">
    <div class="brand">Zappa — Ofertas Shopee<small>⚡ Achou. Conferiu. Zappa.</small></div>
  </div>
  <h1>Vitrine de ofertas: compre aqui ou entre nos grupos</h1>
  <p class="sub">Toque num produto abaixo para comprar na Shopee, ou entre grátis nos grupos para receber as ofertas todo dia.</p>
  <div class="cta-row">
  <a class="cta-telegram" href="https://t.me/zappaoficial"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.4l-3.1 14.7c-.23 1.03-.85 1.28-1.72.8l-4.76-3.51-2.3 2.21c-.25.26-.47.47-.96.47l.35-4.97 9.05-8.18c.39-.35-.09-.54-.61-.19L6.66 12.6 1.85 11.1c-1.05-.33-1.07-1.05.22-1.55l18.8-7.25c.87-.32 1.63.2 1.35 1.55z"/></svg> Grupo no Telegram</a>
  <a class="cta-whatsapp" href="https://chat.whatsapp.com/DzDu0OBWP9JFYavammdHAk"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M11.42 9.49c-.19-.09-1.1-.54-1.27-.61s-.29-.09-.42.1-.48.6-.59.73-.21.14-.4 0a5.13 5.13 0 0 1-1.49-.92 5.25 5.25 0 0 1-1-1.29c-.11-.18 0-.28.08-.38s.18-.21.28-.32a1.39 1.39 0 0 0 .18-.31.38.38 0 0 0 0-.33c0-.09-.42-1-.58-1.37s-.3-.32-.41-.32h-.4a.72.72 0 0 0-.5.23 2.1 2.1 0 0 0-.65 1.55A3.59 3.59 0 0 0 5 8.2 8.32 8.32 0 0 0 8.19 11c.44.19.78.3 1.05.39a2.53 2.53 0 0 0 1.17.07 1.93 1.93 0 0 0 1.26-.88 1.67 1.67 0 0 0 .11-.88c-.05-.07-.17-.12-.36-.21z"/><path d="M13.29 2.68A7.36 7.36 0 0 0 8 .5a7.44 7.44 0 0 0-6.41 11.15l-1 3.85 3.94-1a7.4 7.4 0 0 0 3.55.9H8a7.44 7.44 0 0 0 5.29-12.72zM8 14.12a6.12 6.12 0 0 1-3.15-.87l-.22-.13-2.34.61.62-2.28-.14-.23a6.18 6.18 0 0 1 9.6-7.65 6.12 6.12 0 0 1 1.81 4.37A6.19 6.19 0 0 1 8 14.12z"/></svg> Grupo no WhatsApp</a>
  </div>
  <div class="seals">✓ Preço conferido · ✓ Desconto oficial Shopee · ✓ Grátis</div>

  <input class="search" id="search" type="search" placeholder="Buscar produto…" aria-label="Buscar produto">
  <div class="chips" id="chips">
${chips}
  </div>

  <div class="grid-title">🛒 Ofertas para comprar agora 👇</div>
  <div class="grid" id="grid">
${cards}
  <p class="none" id="none" hidden>Nenhuma oferta encontrada. Tenta outro termo ou categoria.</p>
  </div>

  <footer>⚡ Achou. Conferiu. Zappa. · Ofertas novas todo dia no <a href="https://t.me/zappaoficial">Telegram @zappaoficial</a> e no <a href="https://www.instagram.com/zappa.ofertas/">Instagram @zappa.ofertas</a>.<br>
  O Zappa não vende produtos: os botões levam para a Shopee, onde a compra é feita. Preços e descontos são da Shopee e podem mudar sem aviso.</footer>
</div>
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
  fetchFn?: FetchLike;
  /** Cache de links por superfície (testes). Padrão: data/surface-links.json. */
  surfaceCachePath?: string;
  /** Cliente Shopee injetável (testes: mock, nunca rede). */
  surfaceClient?: Pick<ShopeeClient, 'generateShortLink'>;
  /** Teto de links novos de superfície por geração (testes). */
  surfaceMaxNew?: number;
  /** Arquivo de produtos extras. Padrão: vitrine-extra.json ao lado do state. */
  extraPath?: string;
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
  // Links da superfície com a cadeia zappa|vitrine|mecanismo|fonte
  // (auditoria 2026-12-30): sem isso o cartão reusava o link do post
  // do Telegram — clique creditado ao canal errado — ou link antigo
  // sem cadeia nenhuma. Best-effort: qualquer falha mantém o link do
  // post e a página sai igual.
  try {
    const { links } = await surfaceLinksForState({
      state,
      statePath,
      canal: 'vitrine',
      itemIds: offers.map((o) => o.itemId),
      cachePath: opts.surfaceCachePath,
      ...(opts.surfaceClient ? { client: opts.surfaceClient } : {}),
      maxNew: opts.surfaceMaxNew,
      log: opts.log,
    });
    applySurfaceLinks(offers, links);
  } catch { /* link de superfície nunca derruba a vitrine */ }
  // Extras (fora do robô) entram DEPOIS da marcação de superfície: o
  // link deles é a cadeia própria do produto e não pode ser trocado
  // pela cadeia zappa|vitrine (ver cabeçalho). Eles só ganham o UTM
  // de analytics no render, como qualquer cartão.
  const extraPath =
    opts.extraPath ?? join(dirname(resolve(statePath)), VITRINE_EXTRA_FILENAME);
  const allOffers = mergeVitrineExtras(offers, loadVitrineExtras(extraPath));
  const packsImgDir = join(outDir, '..', 'pacotes', 'img');
  // Cache local permanente: baixa o que falta para a vitrine nunca depender
  // de URL remota temporária (CDN do Telegram expira e o cartão caía no logo).
  await downloadPackImages(allOffers, packsImgDir, opts.fetchFn ?? fetch, opts.log ?? (() => {}));
  const localImages = new Set(
    existsSync(packsImgDir) ? readdirSync(packsImgDir) : [],
  );
  const html = renderVitrinePage(allOffers, {
    generatedAt: (opts.now ?? new Date()).toISOString(),
    localImages,
  });
  mkdirSync(outDir, { recursive: true });
  const pagePath = join(outDir, 'index.html');
  writeFileSync(pagePath, html, 'utf-8');
  return { offers: allOffers.length, outDir, pagePath };
}

export async function main(): Promise<number> {
  try {
    const result = await generateVitrinePage({
      statePath: process.env.STATE_PATH,
      outDir: process.env.VITRINE_OUT_DIR,
      extraPath: process.env.VITRINE_EXTRA_PATH,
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
