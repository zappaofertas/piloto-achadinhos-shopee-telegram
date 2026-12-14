/** Apaga UMA mensagem do canal (duplicata) via Bot API. Manual, via workflow. */
import { callBotApi } from './telegram.js';
const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
const chatId = process.env.TELEGRAM_CHAT_ID ?? '';
const messageId = Number(process.env.MESSAGE_ID ?? '');
if (!token || !chatId || !Number.isInteger(messageId) || messageId <= 0) {
  console.error('Faltam TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID/MESSAGE_ID válido.');
  process.exit(1);
}
await callBotApi(token, 'deleteMessage', { chat_id: chatId, message_id: messageId });
console.log(`Mensagem ${messageId} apagada do canal.`);
