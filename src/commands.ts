/**
 * Comandos do bot — função pura, sem I/O.
 *
 * `handleCommand(text, ctx)` recebe o texto da mensagem e o contexto
 * (admin?, estado do piloto, fila, config) e devolve a resposta + a ação
 * que o chamador (polling) deve aplicar no estado. O polling NUNCA muda o
 * estado sozinho: ele aplica `action` ('pause' | 'resume' | 'postNow').
 *
 * Permissões: só admin (TELEGRAM_ADMIN_IDS) pode /pausar, /retomar e
 * /agora. Qualquer pessoa pode /status e /fila. Não-admin recebe recusa
 * explícita, sem revelar nada além disso.
 *
 * Teto e janela de postagem vêm do motor (config: MAX_POSTS_PER_DAY=20,
 * janela 07:00–22:00 America/Sao_Paulo) via `scheduler.canPostNow` —
 * /agora respeita exatamente as mesmas regras do ciclo automático.
 */
import type { PilotConfig } from './config.js';
import { canPostNow } from './scheduler.js';
import type { Offer, PilotState } from './types.js';

export type CommandAction = 'pause' | 'resume' | 'postNow' | 'none' |
  { type: 'recordResult'; mechanism: string; metrics: { clicks?: number; entries?: number; sales?: number; commission?: number } };

export interface CommandContext {
  /** true se quem enviou está em TELEGRAM_ADMIN_IDS. */
  isAdmin: boolean;
  /** Estado vivo do piloto (PilotState do motor). */
  state: PilotState;
  /** Fila atual (PilotState.queue), já ordenada por score. */
  queue: Offer[];
  /** Config do motor; sem ela, usam-se os defaults (teto 20, 07–22h). */
  cfg?: PilotConfig;
  /** "Agora" injetável (testes). Padrão: new Date(). */
  now?: Date;
}

export interface CommandResult {
  reply: string;
  action: CommandAction;
}

const HELP_TEXT = [
  '🤖 <b>Comandos do piloto Shopee → Telegram</b>',
  '',
  '/status — posts de hoje, fila, pausado, falhas, último ciclo',
  '/fila — as próximas 5 ofertas da fila',
  '/pausar — pausa o piloto (só admin)',
  '/retomar — retoma o piloto (só admin)',
  '/agora — posta a próxima oferta agora (só admin; respeita teto e janela)',
  '/resultado mecanismo cliques=10 entradas=1 vendas=1 comissao=5 — aprendizado próprio (só admin)',
].join('\n');

function formatDateTime(iso: string | null): string {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'inválida';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function formatToday(date: string): string {
  // postsToday.date vem como YYYY-MM-DD; exibe dd/mm.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date === '' ? 'hoje' : date;
  return `${m[2]}/${m[3]}`;
}

/** Extrai o comando (`/status`) e os argumentos, ignorando @nomedobot. */
export function parseCommand(text: string): { command: string; args: string[] } {
  const trimmed = text.trim();
  const [first, ...rest] = trimmed.split(/\s+/);
  const command = (first ?? '').split('@')[0]?.toLowerCase() ?? '';
  return { command, args: rest };
}

function statusReply(ctx: CommandContext): string {
  const { state } = ctx;
  const cap = ctx.cfg?.maxPostsPerDay ?? 20;
  const windowStart = ctx.cfg?.windowStartHour ?? 7;
  const windowEnd = ctx.cfg?.windowEndHour ?? 22;
  const lines = [
    '📊 <b>Status do piloto Shopee → Telegram</b>',
    '',
    `• Posts hoje (${formatToday(state.postsToday.date)}): <b>${state.postsToday.count}/${cap}</b>`,
    `• Fila: <b>${ctx.queue.length}</b> oferta(s) aguardando`,
    `• Pausado: <b>${state.paused ? 'sim ⏸️' : 'não'}</b>`,
    `• Falhas consecutivas: <b>${state.failures}</b>`,
    `• Último ciclo: ${formatDateTime(state.lastRunAt)}`,
    `• Janela de postagem: ${windowStart}:00–${windowEnd}:00 (America/Sao_Paulo)`,
  ];
  const results = Object.entries(state.mechanismResults ?? {}).sort((a,b)=>(b[1].sales+b[1].entries)-(a[1].sales+a[1].entries)).slice(0,5);
  if (results.length) {
    lines.push('', '📈 Resultado por mecanismo:');
    for (const [mech,r] of results) lines.push(`• ${mech}: ${r.posts} posts, ${r.clicks} cliques, ${r.completedOrders ?? r.sales}/${r.orders ?? r.sales} pedidos, ${r.cancelledOrders ?? 0} cancelados, calibração ${r.calibration ?? 0}`);
  }
  return lines.join('\n');
}

function queueReply(ctx: CommandContext): string {
  if (ctx.queue.length === 0) {
    return '📭 A fila está vazia no momento.';
  }
  const lines = ['📋 <b>Próximas ofertas da fila</b>', ''];
  for (const [i, offer] of ctx.queue.slice(0, 5).entries()) {
    const title = offer.title.replace(/\s+/g, ' ').trim().slice(0, 60);
    const discount = offer.discountPct > 0 ? ` −${offer.discountPct}%` : '';
    lines.push(
      `${i + 1}. [score ${offer.score}] ${title} — <b>R$ ${offer.price.toFixed(2).replace('.', ',')}</b>${discount}`,
    );
  }
  if (ctx.queue.length > 5) {
    lines.push('', `…e mais ${ctx.queue.length - 5} na fila.`);
  }
  return lines.join('\n');
}

export function handleCommand(text: string, ctx: CommandContext): CommandResult {
  const { command, args } = parseCommand(text);

  switch (command) {
    case '/status':
      return { reply: statusReply(ctx), action: 'none' };

    case '/fila':
      return { reply: queueReply(ctx), action: 'none' };

    case '/pausar': {
      if (!ctx.isAdmin) {
        return { reply: '⛔ Só o admin pode pausar o piloto.', action: 'none' };
      }
      if (ctx.state.paused) {
        return { reply: '⏸️ O piloto já está pausado. Use /retomar para voltar.', action: 'none' };
      }
      return { reply: '⏸️ Piloto pausado. Nenhuma coleta ou postagem até /retomar.', action: 'pause' };
    }

    case '/retomar': {
      if (!ctx.isAdmin) {
        return { reply: '⛔ Só o admin pode retomar o piloto.', action: 'none' };
      }
      if (!ctx.state.paused) {
        return { reply: '▶️ O piloto já está rodando.', action: 'none' };
      }
      return { reply: '▶️ Piloto retomado. O próximo ciclo volta a coletar e postar.', action: 'resume' };
    }

    case '/agora': {
      if (!ctx.isAdmin) {
        return { reply: '⛔ Só o admin pode forçar um post agora.', action: 'none' };
      }
      if (ctx.state.paused) {
        return { reply: '⏸️ O piloto está pausado. Use /retomar antes de /agora.', action: 'none' };
      }
      if (ctx.queue.length === 0) {
        return { reply: '📭 A fila está vazia — nada para postar agora.', action: 'none' };
      }
      if (ctx.cfg) {
        const blocked = canPostNow(ctx.state, ctx.cfg, ctx.now ?? new Date());
        if (blocked) {
          return { reply: `🚫 Não dá para postar agora: ${blocked}.`, action: 'none' };
        }
      }
      const next = ctx.queue[0];
      return {
        reply: `🚀 Postando agora a próxima da fila: “${next?.title.slice(0, 60) ?? ''}” — R$ ${next?.price.toFixed(2).replace('.', ',') ?? ''}.`,
        action: 'postNow',
      };
    }

    case '/resultado': {
      if (!ctx.isAdmin) return { reply: '⛔ Só o admin pode registrar resultado.', action: 'none' };
      const mechanism = (args[0] ?? '').toLowerCase();
      const metrics: { clicks?: number; entries?: number; sales?: number; commission?: number } = {};
      for (const arg of args.slice(1)) {
        const m = /^(cliques|entradas|vendas|comissao)=([0-9]+(?:[.,][0-9]+)?)$/.exec(arg.toLowerCase());
        if (!m) continue;
        const value = Number(m[2].replace(',', '.'));
        if (m[1] === 'cliques') metrics.clicks = value;
        if (m[1] === 'entradas') metrics.entries = value;
        if (m[1] === 'vendas') metrics.sales = value;
        if (m[1] === 'comissao') metrics.commission = value;
      }
      if (!mechanism || Object.keys(metrics).length === 0) {
        return { reply: 'Uso: /resultado mecanismo cliques=10 entradas=1 vendas=1 comissao=5', action: 'none' };
      }
      return { reply: `📈 Resultado registrado para ${mechanism}: ${JSON.stringify(metrics)}.`, action: { type: 'recordResult', mechanism, metrics } };
    }

    case '/start':
    case '/ajuda':
    case '/help':
      return { reply: HELP_TEXT, action: 'none' };

    default:
      return {
        reply: `❓ Comando não reconhecido.\n\n${HELP_TEXT}`,
        action: 'none',
      };
  }
}
