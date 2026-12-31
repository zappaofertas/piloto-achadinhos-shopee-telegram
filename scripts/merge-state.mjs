#!/usr/bin/env node
/**
 * Merge de data/state.json quando o push do ciclo perde a corrida para
 * outro commit (run 50874706871, 2026-12-21: rebase conflitou, o estado
 * do ciclo morreu no runner — 4 enfileiradas e 1 postada no Telegram
 * sumiram do dedup, risco direto de repetição).
 *
 * Regra: nunca perder postado nem fila de nenhum dos lados.
 * - posted: união por itemId (postedAt mais recente vence), EXCETO
 *   item com lápide em removedPosted (removedAt >= postedAt): a
 *   remoção vence a união. Sem isso, o merge ressuscitava registros
 *   removidos de propósito — em 2026-12-31 as msgs 264/265/266,
 *   removidas no commit 0afd4fa, voltaram 3 min depois no merge
 *   3322169 porque o ciclo partiu de um checkout anterior à remoção;
 * - removedPosted: união por itemId (removedAt mais recente vence);
 * - queue: união por itemId, fora quem já consta postado;
 * - postsToday: maior contagem do mesmo dia (dia mais novo vence);
 * - nextPostAfter/lastRunAt: o mais recente;
 * - paused: true se qualquer lado pausou (segurança);
 * - priceHistory: união sem duplicar (at+price);
 * - mechanismResults: por mecanismo, o de mais posts;
 * - radarObservations: união por produto sem duplicar snapshot;
 * - resultado fase 4: união por hash, registro mais recente vence; agregados do lado com importação mais nova.
 *
 * Uso CLI: node scripts/merge-state.mjs <local.json> <remoto.json> <saida.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function mergeStates(local, remote) {
  const merged = { ...remote, ...local };

  merged.removedPosted = { ...(remote.removedPosted ?? {}) };
  for (const [itemId, tomb] of Object.entries(local.removedPosted ?? {})) {
    const existing = merged.removedPosted[itemId];
    if (!existing || String(tomb?.removedAt ?? '') >= String(existing?.removedAt ?? '')) {
      merged.removedPosted[itemId] = tomb;
    }
  }

  merged.posted = { ...(remote.posted ?? {}) };
  for (const [itemId, rec] of Object.entries(local.posted ?? {})) {
    const existing = merged.posted[itemId];
    if (!existing || String(rec.postedAt ?? '') >= String(existing.postedAt ?? '')) {
      merged.posted[itemId] = rec;
    }
  }
  // Lápide vence a união: registro removido (removedAt >= postedAt)
  // não ressuscita via merge. Post novo do mesmo item (postedAt
  // posterior à remoção) sobrevive e é legítimo.
  for (const [itemId, tomb] of Object.entries(merged.removedPosted)) {
    const rec = merged.posted[itemId];
    if (rec && String(tomb?.removedAt ?? '') >= String(rec.postedAt ?? '')) {
      delete merged.posted[itemId];
    }
  }

  const queueById = new Map();
  for (const offer of [...(remote.queue ?? []), ...(local.queue ?? [])]) {
    if (offer && offer.itemId && !merged.posted[offer.itemId]) queueById.set(offer.itemId, offer);
  }
  merged.queue = [...queueById.values()];

  const lt = local.postsToday ?? { date: '', count: 0 };
  const rt = remote.postsToday ?? { date: '', count: 0 };
  merged.postsToday = lt.date === rt.date
    ? { date: lt.date, count: Math.max(lt.count ?? 0, rt.count ?? 0) }
    : (lt.date > rt.date ? lt : rt);

  for (const field of ['nextPostAfter', 'lastRunAt']) {
    merged[field] = String(local[field] ?? '') >= String(remote[field] ?? '') ? local[field] : remote[field];
  }
  merged.paused = Boolean(local.paused || remote.paused);
  merged.failures = Math.min(local.failures ?? 0, remote.failures ?? 0);

  merged.priceHistory = { ...(remote.priceHistory ?? {}) };
  for (const [itemId, entries] of Object.entries(local.priceHistory ?? {})) {
    const seen = new Set((merged.priceHistory[itemId] ?? []).map((e) => `${e.at}|${e.price}`));
    const union = [...(merged.priceHistory[itemId] ?? [])];
    for (const e of entries ?? []) {
      if (!seen.has(`${e.at}|${e.price}`)) union.push(e);
    }
    merged.priceHistory[itemId] = union.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }

  merged.mechanismResults = { ...(remote.mechanismResults ?? {}) };
  for (const [mech, rec] of Object.entries(local.mechanismResults ?? {})) {
    const existing = merged.mechanismResults[mech];
    if (!existing || (rec.posts ?? 0) >= (existing.posts ?? 0)) merged.mechanismResults[mech] = rec;
  }

  merged.radarObservations = { ...(remote.radarObservations ?? {}) };
  for (const [key, entries] of Object.entries(local.radarObservations ?? {})) {
    const seen = new Set((merged.radarObservations[key] ?? []).map((e) => `${e.source}|${e.postUrl ?? ''}|${e.snapshotAt}`));
    const union = [...(merged.radarObservations[key] ?? [])];
    for (const e of entries ?? []) if (!seen.has(`${e.source}|${e.postUrl ?? ''}|${e.snapshotAt}`)) union.push(e);
    merged.radarObservations[key] = union.slice(-100);
  }
  for (const field of ['conversionResults', 'clickResults', 'resultImports']) {
    merged[field] = { ...(remote[field] ?? {}) };
    for (const [key, rec] of Object.entries(local[field] ?? {})) {
      const existing = merged[field][key];
      const recAt = String(rec.updatedAt ?? rec.importedAt ?? '');
      const existingAt = String(existing?.updatedAt ?? existing?.importedAt ?? '');
      if (!existing || recAt >= existingAt) merged[field][key] = rec;
    }
  }
  merged.expansionSourcePerformance = { ...(remote.expansionSourcePerformance ?? {}) };
  for (const [key, rec] of Object.entries(local.expansionSourcePerformance ?? {})) {
    const existing = merged.expansionSourcePerformance[key];
    if (!existing || (rec.observations ?? 0) > (existing.observations ?? 0) ||
        ((rec.observations ?? 0) === (existing.observations ?? 0) &&
         String(rec.updatedAt ?? '') >= String(existing.updatedAt ?? ''))) {
      merged.expansionSourcePerformance[key] = rec;
    }
  }
  merged.lastResultImportAt = String(local.lastResultImportAt ?? '') >= String(remote.lastResultImportAt ?? '')
    ? local.lastResultImportAt : remote.lastResultImportAt;
  merged.resultAggregates = String(local.lastResultImportAt ?? '') >= String(remote.lastResultImportAt ?? '')
    ? (local.resultAggregates ?? remote.resultAggregates)
    : (remote.resultAggregates ?? local.resultAggregates);
  return merged;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [localPath, remotePath, outPath] = process.argv.slice(2);
  const local = JSON.parse(readFileSync(localPath, 'utf8'));
  const remote = JSON.parse(readFileSync(remotePath, 'utf8'));
  writeFileSync(outPath, JSON.stringify(mergeStates(local, remote), null, 2) + '\n');
  console.log('[merge-state] estados unidos sem perder postado/fila.');
}
