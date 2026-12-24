/**
 * FIDELIDADE ENDURECIDA DO VALIDADO (Fábio, 2026-12-24 14:56 —
 * "apagar a postagem errada e mirar o kit certo"):
 * o ciclo validado do aquecedor de caneca postou a BASE DE SILICONE
 * sozinha (R$ 22,99, 3 vendas, item 41430907457, msg Telegram 243,
 * apagada) no lugar do KIT fiel (caneca cerâmica 380ml + base USB,
 * R$ 95,02, nota 4,6, 156 vendas). Duas travas novas:
 *  1. requiredTerms — grupos obrigatórios COMBINADOS: o título
 *     precisa casar com TODOS os grupos (alternativas com '|');
 *  2. minSold do validado — piso de vendas da entrada/dispatch que
 *     nem a camada outlier/recente dispensa em filterReason.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../dist/config.js';
import { filterReason, isValidatedCandidateTitle, matchesRequiredTermGroups } from '../dist/run.js';
import { inboxEntryToConfig } from '../dist/inbox.js';
import { makeOffer, testConfig } from './helpers.mjs';

const KIT = 'Caneca Cerâmica E Aquecedor Elétrico Indução Portátil 380ml Base USB Esquentar';
const BASE_SILICONE = 'Aquecedor de Caneca USB Silicone Antiderrapante para Mesa';
const GRUPOS = ['caneca', 'aquecedor|base', 'base|ceramica|380ml'];
// Termos soltos ATUALIZADOS na entrada: os antigos ("aquecedor de
// caneca" etc.) casavam na base de silicone e NÃO casavam no título
// real do kit ("Caneca Cerâmica E Aquecedor Elétrico Indução...").
const TERMOS = ['aquecedor de caneca', 'caneca ceramica', 'aquecedor eletrico', 'base usb esquentar'];

test('grupos obrigatórios: kit caneca+base passa, base de silicone sozinha não', () => {
  assert.equal(matchesRequiredTermGroups(KIT, GRUPOS), true);
  assert.equal(matchesRequiredTermGroups(BASE_SILICONE, GRUPOS), false);
  // Sem grupos configurados, nada muda (comportamento anterior).
  assert.equal(matchesRequiredTermGroups(BASE_SILICONE, []), true);
});

test('candidato validado exige termo de fidelidade E todos os grupos', () => {
  assert.equal(isValidatedCandidateTitle(KIT, TERMOS, GRUPOS), true);
  assert.equal(isValidatedCandidateTitle(BASE_SILICONE, TERMOS, GRUPOS), false);
});

test('payload validado carrega requiredTerms e minSold para a config', () => {
  const cfg = loadConfig({
    VALIDATED_PRODUCT: 'true',
    VALIDATED_PAYLOAD_JSON: JSON.stringify({
      terms: TERMOS,
      requiredTerms: GRUPOS,
      minSold: 100,
      tier: 'outlier',
    }),
  });
  assert.deepEqual(cfg.validatedRequiredTerms, GRUPOS);
  assert.equal(cfg.validatedMinSold, 100);
  const envCfg = loadConfig({ VALIDATED_REQUIRED_TERMS: 'caneca;aquecedor|base', VALIDATED_MIN_SOLD: '100' });
  assert.deepEqual(envCfg.validatedRequiredTerms, ['caneca', 'aquecedor|base']);
  assert.equal(envCfg.validatedMinSold, 100);
  // Default: sem travas próprias.
  assert.deepEqual(loadConfig({}).validatedRequiredTerms, []);
  assert.equal(loadConfig({}).validatedMinSold, 0);
});

test('entrada do inbox leva requiredTerms/minSold para a config do ciclo', () => {
  const vcfg = inboxEntryToConfig(testConfig(), {
    id: 'aquecedor-caneca-eletrico-2026-12-24',
    status: 'pending',
    searchKeyword: 'aquecedor de caneca',
    terms: TERMOS,
    requiredTerms: GRUPOS,
    minSold: 100,
    tier: 'outlier',
  });
  assert.deepEqual(vcfg.validatedRequiredTerms, GRUPOS);
  assert.equal(vcfg.validatedMinSold, 100);
});

test('filterReason: minSold do validado barra outlier de 3 vendas e poupa o kit de 156', () => {
  const cfg = testConfig({
    VALIDATED_PRODUCT: 'true',
    VALIDATED_PAYLOAD_JSON: JSON.stringify({ terms: TERMOS, requiredTerms: GRUPOS, minSold: 100, tier: 'outlier' }),
  });
  const baseSilicone = makeOffer({
    itemId: '41430907457', title: BASE_SILICONE, keyword: 'aquecedor de caneca',
    price: 22.99, discountPct: 62, rating: 5, sold: 3,
    validated: true, validatedTier: 'outlier',
  });
  assert.match(filterReason(baseSilicone, cfg) ?? '', /vendas 3 abaixo do mínimo do validado 100/);
  const kit = makeOffer({
    itemId: '20000000156', title: KIT, keyword: 'aquecedor de caneca',
    price: 95.02, discountPct: 20, rating: 4.6, sold: 156,
    validated: true, validatedTier: 'outlier',
  });
  assert.doesNotMatch(filterReason(kit, cfg) ?? '', /mínimo do validado/);
  // Sem minSold configurado, a camada outlier segue dispensando vendas.
  const cfgLivre = testConfig({ VALIDATED_PRODUCT: 'true' });
  assert.doesNotMatch(filterReason(baseSilicone, cfgLivre) ?? '', /mínimo do validado/);
});
