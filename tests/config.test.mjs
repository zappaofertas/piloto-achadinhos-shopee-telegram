/** Config: defaults seguros, TELEGRAM_ADMIN_IDS, canPostReally. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canPostReally, hasShopeeCredentials, loadConfig, parseAdminIds } from '../dist/config.js';

test('defaults seguros: dry-run ligado, postagem desligada, janela 07–22, teto 20, limiar 60', () => {
  const cfg = loadConfig({});
  assert.equal(cfg.dryRun, true);
  assert.equal(cfg.postingEnabled, false);
  assert.equal(cfg.windowStartHour, 7);
  assert.equal(cfg.windowEndHour, 22);
  assert.equal(cfg.maxPostsPerDay, 20);
  assert.equal(cfg.minScore, 60);
  assert.equal(cfg.minDiscountPct, 10); // régua descida por ordem do Fábio 2026-12-24 13:31 (era 20)
  assert.equal(cfg.maxPrice, 1000); // teto subido por ordem do Fábio 2026-12-24 14:39 (era 500)
  assert.equal(cfg.minIntervalMinutes, 25);
  assert.equal(cfg.maxIntervalMinutes, 45);
  assert.equal(cfg.maxConsecutiveFailures, 3);
  assert.equal(cfg.dedupDays, 30); // memória anti-repetição de 30 dias (regra 29, 2026-12-31; era 7 até 2026-12-30)
  assert.equal(cfg.timezone, 'America/Sao_Paulo');
  assert.deepEqual(cfg.telegramAdminIds, []);
});

test('parseAdminIds: "123, 456" -> ["123","456"]; vazio/undefined -> []', () => {
  assert.deepEqual(parseAdminIds('123,456'), ['123', '456']);
  assert.deepEqual(parseAdminIds('123, 456 , ,789'), ['123', '456', '789']);
  assert.deepEqual(parseAdminIds(''), []);
  assert.deepEqual(parseAdminIds(undefined), []);
});

test('TELEGRAM_ADMIN_IDS é lido do env para a config', () => {
  const cfg = loadConfig({ TELEGRAM_ADMIN_IDS: '111, 222' });
  assert.deepEqual(cfg.telegramAdminIds, ['111', '222']);
});

test('canPostReally exige as 3 condições juntas', () => {
  const base = loadConfig({
    TELEGRAM_BOT_TOKEN: '123:abc', POSTING_ENABLED: 'true', DRY_RUN: 'false',
  });
  assert.equal(canPostReally(base), true);
  assert.equal(canPostReally({ ...base, dryRun: true }), false);
  assert.equal(canPostReally({ ...base, postingEnabled: false }), false);
  assert.equal(canPostReally({ ...base, telegramBotToken: '' }), false);
});

test('hasShopeeCredentials exige appId E secret', () => {
  assert.equal(hasShopeeCredentials(loadConfig({ SHOPEE_APP_ID: 'x', SHOPEE_APP_SECRET: 'y' })), true);
  assert.equal(hasShopeeCredentials(loadConfig({ SHOPEE_APP_ID: 'x' })), false);
  assert.equal(hasShopeeCredentials(loadConfig({})), false);
});

test('valores inválidos caem para o default (não quebram o ciclo)', () => {
  const cfg = loadConfig({ MAX_POSTS_PER_DAY: 'banana', DRY_RUN: 'sim' });
  assert.equal(cfg.maxPostsPerDay, 20);
  assert.equal(cfg.dryRun, false); // 'sim' !== 'true' -> false (só 'true' liga)
});

test('VALIDATED_PAYLOAD_JSON agrupa Radar fases 1-3 sem estourar inputs do GitHub', () => {
  const cfg = loadConfig({
    VALIDATED_PAYLOAD_JSON: JSON.stringify({
      validatedProduct: true,
      terms: ['tesoura', 'cinco lâminas'],
      tier: 'outlier',
      plays: 137505,
      fidelity: 'faithful',
      comments: 1397,
      profileMedianPlays: 20000,
      form: true,
      mechanism: true,
      imageDescription: true,
      curatedProfile: true,
      publishedAt: '2026-12-21T08:00:00-03:00',
      snapshotAt: '2026-12-21T14:00:00-03:00',
      previousPlays: 90000,
      previousComments: 900,
      previousSnapshotAt: '2026-12-21T11:00:00-03:00',
      referenceProfile: '@achadinhos_imperr',
      referencePostUrl: 'https://example.invalid/post',
      source: 'shopee-videos',
      videoDemonstrated: true,
      videoSales: 1200,
      videoCreators: 3,
      commentSamples: ['quero link', 'vou comprar'],
      productKey: 'tesoura-5-laminas',
      observations: [{ source: '@achadinhos_imperr', plays: 137505 }],
      reference: {
        title: 'Tesoura 5 lâminas',
        category: 'cozinha',
        form: 'tesoura',
        mechanism: 'cinco lâminas paralelas',
        imageDescription: 'foto conferida',
      },
      distinctiveFeatures: ['cinco lâminas', 'corte em tiras'],
      candidateEvidence: { '123': { checks: { form: true } } },
    }),
  });
  assert.equal(cfg.validatedProduct, true);
  assert.deepEqual(cfg.validatedTerms, ['tesoura', 'cinco lâminas']);
  assert.equal(cfg.validatedTier, 'outlier');
  assert.equal(cfg.validatedPlays, 137505);
  assert.equal(cfg.validatedComments, 1397);
  assert.equal(cfg.validatedCuratedProfile, true);
  assert.equal(cfg.validatedPreviousPlays, 90000);
  assert.equal(cfg.referenceProfile, '@achadinhos_imperr');
  assert.equal(cfg.validatedSource, 'shopee-videos');
  assert.equal(cfg.videoDemonstrated, true);
  assert.deepEqual(cfg.validatedCommentSamples, ['quero link', 'vou comprar']);
  assert.equal(cfg.validatedProductKey, 'tesoura-5-laminas');
  assert.match(cfg.validatedObservationsJson, /137505/);
  assert.equal(cfg.validatedReferenceMechanism, 'cinco lâminas paralelas');
  assert.deepEqual(cfg.validatedDistinctiveFeatures, ['cinco lâminas', 'corte em tiras']);
  assert.match(cfg.validatedCandidateEvidenceJson, /"123"/);
});

test('payload inválido não quebra ciclo e env individual antiga tem precedência', () => {
  assert.equal(loadConfig({ VALIDATED_PAYLOAD_JSON: '{quebrado' }).validatedProduct, false);
  const cfg = loadConfig({
    VALIDATED_PRODUCT: 'false',
    VALIDATED_PLAYS: '42',
    VALIDATED_PAYLOAD_JSON: JSON.stringify({ validatedProduct: true, plays: 999 }),
  });
  assert.equal(cfg.validatedProduct, false);
  assert.equal(cfg.validatedPlays, 42);
});

test('pilot.yml respeita limite de 25 inputs do workflow_dispatch', () => {
  const yml = readFileSync(new URL('../.github/workflows/pilot.yml', import.meta.url), 'utf8');
  const dispatch = yml.split('workflow_dispatch:')[1].split('\npermissions:')[0];
  const inputs = [...dispatch.matchAll(/^      ([a-z][a-z0-9_]*):$/gm)].map((m) => m[1]);
  assert.ok(inputs.length <= 25, `inputs=${inputs.length}`);
  assert.deepEqual(inputs, [
    'keyword',
    'interval_minutes',
    'search_pages',
    'window_start_hour',
    'validated_product',
    'validated_payload_json',
  ]);
});
