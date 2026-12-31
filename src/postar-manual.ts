/**
 * Postagem MANUAL única no canal — via workflow (postar-manual.yml).
 *
 * Para produtos que o Fábio manda postar fora do ciclo de descoberta
 * (ex.: o clareador Clear Beauty do sistema clone, 2026-12-30), com um
 * link de botão FIXO definido por ele. O ciclo normal NÃO serve para
 * isso: na revalidação pré-post ele substitui a oferta pelos dados da
 * API e gera um link curto novo com a cadeia do robô
 * (zappa|telegram|...), apagando qualquer link pré-definido.
 *
 * Este script usa SOMENTE o maquinário do próprio piloto:
 * - dados reais do anúncio via ShopeeClient.getOffer (API oficial);
 *   item fora da API = aborta, nada é inventado;
 * - legenda e botão via templates.formatOfferMessage (mesmo formato
 *   de todos os posts do canal), com offer.shortUrl fixo — o campo
 *   que offerLink() prioriza;
 * - envio via telegram.postOffer (mesma função do ciclo);
 * - registro via state.markPosted (posted + contador do dia + sai da
 *   fila) e recordPrice, persistido pelo workflow com o mesmo merge
 *   de estado do pilot.yml.
 *
 * Trava anti-duplicata: se o itemId já está em state.posted, aborta.
 * NENHUM portão de seleção é afrouxado: este caminho não enfileira
 * nem posta itens do ciclo — é uma ordem direta e registrada do Fábio.
 *
 * Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, SHOPEE_APP_ID,
 * SHOPEE_APP_SECRET, ITEM_ID, POST_URL; opcionais POST_KEYWORD
 * (default 'clareador'), POST_SUBIDS (cadeia do link, separada por
 * '|', gravada no registro só para contabilidade).
 */
import { config } from './config.js';
import { ShopeeClient } from './shopee.js';
import { postOffer } from './telegram.js';
import { formatOfferMessage } from './templates.js';
import {
  loadState,
  saveState,
  markPosted,
  recordPrice,
  DEFAULT_STATE_PATH,
} from './state.js';
import type { Offer } from './types.js';

const itemId = (process.env.ITEM_ID ?? '').trim();
const postUrl = (process.env.POST_URL ?? '').trim();
const keyword = (process.env.POST_KEYWORD ?? '').trim() || 'clareador';
const subIds = (process.env.POST_SUBIDS ?? '')
  .split('|')
  .map((s) => s.trim())
  .filter(Boolean);

if (!/^\d+$/.test(itemId)) {
  console.error('ITEM_ID inválido (esperado numérico).');
  process.exit(1);
}
if (!/^https:\/\/s\.shopee\.com\.br\/\S+$/.test(postUrl)) {
  console.error('POST_URL inválido (esperado link curto https://s.shopee.com.br/...).');
  process.exit(1);
}
if (!config.telegramBotToken || !config.telegramChatId) {
  console.error('Faltam TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID.');
  process.exit(1);
}
if (!config.shopeeAppId || !config.shopeeAppSecret) {
  console.error('Faltam SHOPEE_APP_ID/SHOPEE_APP_SECRET (dados reais vêm da API).');
  process.exit(1);
}

const client = new ShopeeClient(config);
const fresh = await client.getOffer(itemId, keyword);
if (!fresh) {
  console.error(`Item ${itemId} não retornou da API oficial da Shopee — nada postado.`);
  process.exit(1);
}

const state = loadState(DEFAULT_STATE_PATH);
if (state.posted[itemId]) {
  console.error(
    `Item ${itemId} já está em state.posted (msg ${state.posted[itemId].telegramMessageId ?? '?'} em ${state.posted[itemId].postedAt}) — anti-duplicata, nada postado.`,
  );
  process.exit(1);
}

const offer: Offer = {
  ...fresh,
  keyword,
  category: 'manual',
  sourceDetail: 'manual',
  shortUrl: postUrl,
  ...(subIds.length ? { subIds } : {}),
};

const message = formatOfferMessage(offer);
console.log('--- legenda que vai ao canal ---');
console.log(message.caption);
console.log(`--- botão: ${message.keyboard?.inline_keyboard?.[0]?.[0]?.url ?? '(sem botão)'} ---`);
console.log(
  `--- dados reais da API: "${fresh.title}" | R$ ${fresh.price.toFixed(2)} | de R$ ${fresh.originalPrice.toFixed(2)} | -${fresh.discountPct}% | nota ${fresh.rating} | ${fresh.sold} vendidos | loja ${fresh.shopName ?? '(sem nome)'} ---`,
);

const result = await postOffer(config.telegramBotToken, config.telegramChatId, offer);
if (!result.ok || typeof result.messageId !== 'number') {
  console.error('Envio ao Telegram não retornou ok/message_id — nada registrado.');
  process.exit(1);
}

const at = new Date().toISOString();
markPosted(state, { ...offer, postedAt: at }, at, result.messageId);
recordPrice(state, itemId, offer.price, at);
saveState(state, DEFAULT_STATE_PATH);
console.log(
  `POSTADO msg ${result.messageId}: "${offer.title}" | R$ ${offer.price.toFixed(2)} | link ${postUrl} | registrado em state.posted (mecanismo via markPosted).`,
);
