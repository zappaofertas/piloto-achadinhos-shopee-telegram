#!/usr/bin/env node
/**
 * Merge de data/validated-inbox.json quando o push do ciclo perde a
 * corrida para outro commit (mesma situação do merge-state.mjs, run
 * 50874706871). Sem merge, o reset para o remoto apagaria o consumo
 * marcado pelo ciclo (entradas voltariam a "pending" e seriam
 * reprocessadas para sempre — o deadlock corrigido em 2026-12-25) ou
 * derrubaria entradas novas gravadas por commits manuais entre o
 * checkout e o push.
 *
 * Regra: nunca perder consumo marcado nem entrada nova de nenhum lado.
 * - União por id de entrada;
 * - mesmo id nos dois lados: registro CONSUMIDO (status queued/discarded)
 *   vence "pending" — consumo é fato já executado (oferta enfileirada ou
 *   descartada com motivo) e não pode ressuscitar como pendente;
 * - consumido nos dois lados: vence o de consumedAt mais recente;
 * - pendente nos dois lados: vence o REMOTO (edições manuais posteriores
 *   ao checkout são a intenção humana mais nova) — EXCETO a contabilidade
 *   de tentativas do ciclo (attempts/lastOutcome/lastAttemptAt, correção
 *   inbox 2026-12-30): é registro de trabalho já executado, e a versão
 *   com MAIS tentativas a fornece (sem isso, toda corrida apagava o
 *   histórico de tentativas das entradas seguradas para nova tentativa);
 * - id só no remoto: fica (entrada nova de commit manual);
 * - id só no local: só fica se estiver consumido (registro de trabalho
 *   já feito); pendente só no local foi removido no remoto de propósito
 *   e NÃO ressuscita.
 * - Ordem: a do remoto (base mais nova, com os acréscimos manuais nas
 *   posições deles), com os registros locais-only consumidos ao fim.
 *
 * Uso CLI: node scripts/merge-inbox.mjs <local.json> <remoto.json> <saida.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const isConsumed = (e) => Boolean(e) && typeof e.status === 'string' && e.status !== 'pending';

function pickWinner(local, remote) {
  const lc = isConsumed(local);
  const rc = isConsumed(remote);
  if (lc && !rc) return local;
  if (rc && !lc) return remote;
  if (lc && rc) {
    return String(local.consumedAt ?? '') >= String(remote.consumedAt ?? '') ? local : remote;
  }
  // Pendente nos dois lados: base é o remoto (edição manual mais nova),
  // mas a contabilidade de tentativas do ciclo não se perde na corrida:
  // quem tem MAIS tentativas fornece attempts/lastOutcome/lastAttemptAt.
  const la = Number(local.attempts ?? 0);
  const ra = Number(remote.attempts ?? 0);
  if (la > ra) {
    return {
      ...remote,
      attempts: local.attempts,
      lastOutcome: local.lastOutcome,
      lastAttemptAt: local.lastAttemptAt,
    };
  }
  return remote;
}

export function mergeInboxEntries(local, remote) {
  const localById = new Map();
  for (const e of Array.isArray(local) ? local : []) {
    if (e && typeof e.id === 'string') localById.set(e.id, e);
  }
  const merged = [];
  const seen = new Set();
  for (const r of Array.isArray(remote) ? remote : []) {
    if (!r || typeof r.id !== 'string' || seen.has(r.id)) continue;
    seen.add(r.id);
    const l = localById.get(r.id);
    merged.push(l ? pickWinner(l, r) : r);
  }
  for (const l of Array.isArray(local) ? local : []) {
    if (!l || typeof l.id !== 'string' || seen.has(l.id)) continue;
    seen.add(l.id);
    if (isConsumed(l)) merged.push(l);
  }
  return merged;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const [localPath, remotePath, outPath] = process.argv.slice(2);
  if (!localPath || !remotePath || !outPath) {
    console.error('uso: node scripts/merge-inbox.mjs <local.json> <remoto.json> <saida.json>');
    process.exit(2);
  }
  const local = JSON.parse(readFileSync(localPath, 'utf-8'));
  const remote = JSON.parse(readFileSync(remotePath, 'utf-8'));
  const merged = mergeInboxEntries(local, remote);
  writeFileSync(outPath, JSON.stringify(merged, null, 2) + '\n', 'utf-8');
  console.log(`merge-inbox: ${merged.length} entradas (local ${local.length}, remoto ${remote.length})`);
}
