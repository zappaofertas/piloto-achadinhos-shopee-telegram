/**
 * Links das DMs do Instagram (canal instagram) — auditoria 2026-12-30.
 * Tudo mock: nenhuma rede, nenhum segredo real.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTAGRAM_DM_CANAL,
  INSTAGRAM_DM_DEFAULT_ITEMS,
  generateInstagramDmLinks,
  parseInstagramLinksArgs,
} from '../dist/instagram-links.js';

const state = {
  posted: {
    '58214463579': {
      postedAt: '2026-12-24T18:05:27.301Z',
      mechanism: 'caneca',
      subIds: ['zappa', 'telegram', 'caneca', 'emagrecerpermanente'],
      referenceProfile: 'emagrecerpermanente',
      discoverySource: 'reference-profile',
      discoveryLane: 'validated',
      affiliateUrl: 'https://s.shopee.com.br/30qadOemTr',
      shortUrl: 'https://s.shopee.com.br/30qadOemTr',
    },
    '23698370339': {
      postedAt: '2026-12-22T12:10:51.545Z',
      mechanism: 'casa-inteligente',
      subIds: ['zappa', 'telegram', 'casa-inteligente', 'core'],
      discoveryLane: 'core',
      affiliateUrl: 'https://s.shopee.com.br/115SNA1OV5',
      shortUrl: 'https://s.shopee.com.br/115SNA1OV5',
    },
  },
};

test('padrão são os 4 produtos das DMs, canal instagram', () => {
  assert.equal(INSTAGRAM_DM_CANAL, 'instagram');
  assert.deepEqual([...INSTAGRAM_DM_DEFAULT_ITEMS], [
    '58255712113',
    '58214463579',
    '23197998299',
    '23698370339',
  ]);
});

test('gera pela rota de superfície com canal instagram e reporta a cadeia ÚNICA sem hífen (migração 2026-12-31)', async () => {
  const calls = [];
  const results = await generateInstagramDmLinks({
    state,
    itemIds: ['58214463579', '23698370339'],
    log: () => {},
    resolveLinks: async (opts) => {
      calls.push(opts);
      return {
        links: new Map([
          ['58214463579', 'https://s.shopee.com.br/IGCANECA1'],
          ['23698370339', 'https://s.shopee.com.br/IGTOMADA1'],
        ]),
        generated: 2,
        failed: 0,
        changed: true,
        canal: opts.canal,
      };
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].canal, 'instagram');
  assert.deepEqual(calls[0].itemIds, ['58214463579', '23698370339']);
  assert.deepEqual(results, [
    {
      itemId: '58214463579',
      chain: 'fabio|instagram|caneca|cliquepremiado',
      url: 'https://s.shopee.com.br/IGCANECA1',
    },
    {
      itemId: '23698370339',
      chain: 'fabio|instagram|casainteligente|cliquepremiado',
      url: 'https://s.shopee.com.br/IGTOMADA1',
    },
  ]);
});

test('item fora do posted ou sem link resolvido volta url null', async () => {
  const results = await generateInstagramDmLinks({
    state,
    itemIds: ['58214463579', '99999999999'],
    log: () => {},
    resolveLinks: async () => ({
      links: new Map(),
      generated: 0,
      failed: 0,
      changed: false,
      canal: 'instagram',
    }),
  });
  assert.equal(results[0].url, null);
  assert.equal(results[0].chain, 'fabio|instagram|caneca|cliquepremiado');
  assert.equal(results[1].url, null);
  assert.equal(results[1].chain, '');
});

test('parse de --items e --state', () => {
  assert.deepEqual(parseInstagramLinksArgs(['--items', '1, 2 ,3', '--state', 'x.json']), {
    itemIds: ['1', '2', '3'],
    statePath: 'x.json',
  });
  assert.deepEqual(parseInstagramLinksArgs([]), {});
});
