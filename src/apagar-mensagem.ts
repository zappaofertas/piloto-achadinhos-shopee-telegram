/**
 * Apaga mensagens do canal via Bot API. Manual, via workflow.
 * MESSAGE_IDS: lista separada por vírgula (lote, ex. limpeza de commodity
 * fraco — Fábio 22/12). MESSAGE_ID: uma só (compatibilidade).
 * deleteMessages em blocos de até 100; se um bloco falhar, tenta uma a
 * uma para não travar o lote, e reporta cada falha (exit 1 se alguma).
 */
import { callBotApi } from './telegram.js';

const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
const chatId = process.env.TELEGRAM_CHAT_ID ?? '';
const raw = process.env.MESSAGE_IDS || process.env.MESSAGE_ID || '';
const ids = [...new Set(raw.split(/[,\s]+/).filter(Boolean).map(Number))];
if (!token || !chatId || ids.length === 0 || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
  console.error('Faltam TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID/MESSAGE_IDS válido.');
  process.exit(1);
}

let deleted = 0;
const failed: Array<{ id: number; error: string }> = [];
for (let i = 0; i < ids.length; i += 100) {
  const chunk = ids.slice(i, i + 100);
  try {
    await callBotApi(token, 'deleteMessages', { chat_id: chatId, message_ids: chunk });
    deleted += chunk.length;
    console.log(`Apagadas ${chunk.length} mensagens: ${chunk.join(',')}`);
  } catch (err) {
    console.log(`Bloco falhou (${err instanceof Error ? err.message : String(err)}); tentando uma a uma.`);
    for (const id of chunk) {
      try {
        await callBotApi(token, 'deleteMessage', { chat_id: chatId, message_id: id });
        deleted += 1;
        console.log(`Mensagem ${id} apagada do canal.`);
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        failed.push({ id, error });
        console.log(`FALHA ao apagar ${id}: ${error}`);
      }
    }
  }
}
console.log(`Resumo: ${deleted}/${ids.length} apagadas, ${failed.length} falhas.`);
if (failed.length > 0) process.exit(1);
