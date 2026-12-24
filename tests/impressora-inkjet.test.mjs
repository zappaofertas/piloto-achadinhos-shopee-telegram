/** Impressora inkjet de mão (2026-12-24, referência enviada pelo Fábio —
 * Reel @gabienaomi_br, 739.203 plays, 761 comentários): mecanismo próprio
 * 'impressora-inkjet-mao', distinto da mini impressora térmica de
 * etiquetas. Sem a regra, os anúncios fiéis caíam em 'outros' e o teto
 * da fila de 'outros' (2) — ocupado por 2 impressoras de etiquetas
 * também não classificadas — bloqueou os 7 fiéis do ciclo dedicado
 * (run 51636584900: "Rejeições: fila=7", 0 enfileiradas). */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mechanismOf,
  broadCategoryOf,
  queueCapReason,
} from '../dist/dedup.js';
import { telegramApprovalBlocks } from '../dist/run.js';

test('taxonomia: impressora inkjet de mão ganha mecanismo próprio', () => {
  assert.equal(mechanismOf({ title: 'Impressora Portátil de Mão 12.7mm Inkjet para Texto QR Código Barras Lote Logotipo Data Jato De Tinta' }), 'impressora-inkjet-mao');
  assert.equal(mechanismOf({ title: 'Impressora a jato de tinta portátil de 12.7mm com suporte para impressão' }), 'impressora-inkjet-mao');
  assert.equal(mechanismOf({ title: 'Mini Impressora Inkjet Portátil de Mão 12.7mm Touchscreen' }), 'impressora-inkjet-mao');
});

test('taxonomia: impressora térmica de etiquetas NÃO vira inkjet', () => {
  assert.equal(mechanismOf({ title: 'Niimbot D110 Impressora de Etiquetas Inteligente Térmica Bluetooth Impressora sem Tinta para iOS Android' }), 'outros');
  assert.equal(mechanismOf({ title: 'Mini Impressora Térmica Portátil Bluetooth para Etiquetas' }), 'mini-impressora');
});

test('categoria ampla: inkjet de mão é equipamento de trabalho', () => {
  assert.equal(broadCategoryOf({ title: 'Impressora Portátil de Mão Inkjet 12.7mm' }), 'ferramentas');
});

test('postagem: carona fiel NÃO é descartada pela reprovação de Telegram do motor', () => {
  // Caso real: item 40866781986 enfileirou validado outlier e o
  // tryPostOffer descartou 2x (runs 51639612680/51639916468) porque o
  // motor reprovou a distribuição (anúncio com vendas fracas).
  const ride = {
    validated: true, validatedTier: 'outlier',
    opportunity: { approvals: { distribution: { telegram: { status: 'rejeitado' } } } },
  };
  assert.equal(telegramApprovalBlocks(ride), false);
  // Sem ser carona fiel, o portão continua travando (auditoria 2026-12-23).
  const common = {
    validated: false,
    opportunity: { approvals: { distribution: { telegram: { status: 'rejeitado' } } } },
  };
  assert.equal(telegramApprovalBlocks(common), true);
  const adjacent = {
    validated: true, validatedTier: 'adjacent',
    opportunity: { approvals: { distribution: { telegram: { status: 'rejeitado' } } } },
  };
  assert.equal(telegramApprovalBlocks(adjacent), true);
});

test('fila: inkjet NÃO é bloqueada pela fila de outros/etiquetas', () => {
  const queue = [
    { itemId: '15550699620', title: 'Niimbot D110 Impressora de Etiquetas Inteligente Térmica Bluetooth Impressora sem Tinta para iOS Android' },
    { itemId: '44656364905', title: 'Impressora De Etiquetas Bluetooth Portátil Modelo L12-Inclui 1 Rolo De Papel De Etiqueta Térmica Grátis' },
  ];
  const candidate = { itemId: '40866781986', title: 'Impressora Portátil de Mão 12.7mm Inkjet para Texto QR Código Barras Logotipo' };
  assert.equal(queueCapReason(candidate, queue), null);
});
