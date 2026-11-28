import { settings } from '../config/settings.js';
import { commandQueue } from './commandQueue.js';
import { messageCache } from '../utils/messageCache.js';

/**
 * Teruskan pesan ber-prefix ke router. Fitur non-command sengaja tidak diproses.
 * @param {object} sock Socket WhatsApp aktif.
 * @param {object} m Pesan masuk dari Baileys.
 */
export const handleMessage = async (sock, m) => {
    if (m.key.fromMe) return;

    const messageId = m.key.id;
    if (messageCache.has(messageId)) return;
    messageCache.add(messageId);

    const text = (
        m.message?.conversation ||
        m.message?.extendedTextMessage?.text ||
        m.message?.imageMessage?.caption ||
        m.message?.videoMessage?.caption ||
        ''
    ).trim();

    if (!text.startsWith(settings.prefix)) return;

    await commandQueue.push(sock, m, text);
};
