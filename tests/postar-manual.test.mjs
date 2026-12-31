/** Post manual (clareador, 2026-12-30): mecanismo próprio na taxonomia e
 *  botão do post com o link fixo via shortUrl (offerLink prioriza shortUrl). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mechanismOf, broadCategoryOf } from '../dist/dedup.js';
import { formatOfferMessage } from '../dist/templates.js';
import { emptyState, markPosted } from '../dist/state.js';

const LINK_CLONE = 'https://s.shopee.com.br/30qkcWD3n9';

function ofertaClareador() {
  return {
    id: 'shopee:21699840214',
    source: 'shopee',
    itemId: '21699840214',
    title: 'Clareador de Virilha e Axilas Creme Uniformizador',
    imageUrl: 'https://exemplo.invalid/foto.jpg',
    price: 29.9,
    originalPrice: 59.9,
    discountPct: 50,
    rating: 4.8,
    sold: 500,
    commissionRate: 0,
    commission: 0,
    affiliateUrl: 'https://shopee.com.br/produto-i.1220447560.21699840214',
    keyword: 'clareador',
    category: 'manual',
    score: 0,
    firstSeenAt: '2026-12-30T00:00:00.000Z',
    lastPrice: 0,
    lastCheckedAt: '2026-12-30T00:00:00.000Z',
    sourceDetail: 'manual',
    shortUrl: LINK_CLONE,
    subIds: ['fabio', 'instagram', 'clareadordevirilha', 'cliquepremiado'],
  };
}

test('clareador é mecanismo próprio, categoria ampla beleza', () => {
  const offer = ofertaClareador();
  assert.equal(mechanismOf(offer), 'clareador');
  assert.equal(broadCategoryOf(offer), 'beleza');
  // Pela keyword também (título sem a palavra não pode cair em 'outros').
  assert.equal(mechanismOf({ title: 'Creme uniformizador intimo', keyword: 'clareador' }), 'clareador');
});

test('formatOfferMessage usa o link fixo (shortUrl) no botão', () => {
  const msg = formatOfferMessage(ofertaClareador());
  assert.equal(msg.keyboard.inline_keyboard[0][0].url, LINK_CLONE);
  assert.match(msg.caption, /PREÇO CONFERIDO/);
  assert.match(msg.caption, /R\$\s29,90/);
});

test('markPosted registra o post manual com link, cadeia e mecanismo', () => {
  const state = emptyState();
  const offer = ofertaClareador();
  markPosted(state, offer, '2026-12-31T03:00:00.000Z', 262);
  const rec = state.posted['21699840214'];
  assert.ok(rec);
  assert.equal(rec.telegramMessageId, 262);
  assert.equal(rec.shortUrl, LINK_CLONE);
  assert.deepEqual(rec.subIds, ['fabio', 'instagram', 'clareadordevirilha', 'cliquepremiado']);
  assert.equal(rec.mechanism, 'clareador');
  assert.equal(rec.broadCategory, 'beleza');
  assert.equal(rec.channel, 'telegram');
  assert.equal(state.postsToday.count, 1);
});
