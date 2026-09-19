import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const baileys = require('@whiskeysockets/baileys');

const { 
    default: makeWASocket, 
    useMultiFileAuthState, 
    DisconnectReason, 
    fetchLatestBaileysVersion,
    getAggregateVotesInPollMessage
} = baileys;

import { Boom } from '@hapi/boom';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import path from 'path';
import { log } from '../utils/logger.js';
import { handleMessage } from './messageHandler.js';

const SESSION_PATH = path.resolve(process.cwd(), 'session_v2');
const pollStore = new Map();

export const addToPollStore = (remoteJid, msgId, message) => {
    pollStore.set(`${remoteJid}:${msgId}`, message);
    if (pollStore.size > 100) pollStore.delete(pollStore.keys().next().value);
};

let currentSock = null;
let reconnectAttempt = 0;
let reconnectTimer = null;

const sockProxy = new Proxy({}, {
    get: (target, prop) => {
        if (!currentSock) return undefined;
        if (prop === '__isProxy') return true;
        if (prop === '__raw') return currentSock;
        
        const val = Reflect.get(currentSock, prop);
        return typeof val === 'function' ? val.bind(currentSock) : val;
    }
});

export const connectToWhatsApp = async () => {
    // Cancel any pending reconnect timer
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    // Properly end old socket before creating new one
    if (currentSock) {
        try {
            currentSock.end(undefined);
        } catch (_) {}
        currentSock = null;
    }

    log.info(`Using session directory: ${SESSION_PATH}`);
    const { state, saveCreds } = await useMultiFileAuthState(SESSION_PATH);
    const { version } = await fetchLatestBaileysVersion();

    log.wa(`Starting WhatsApp Bot v${version.join('.')}...`);

    const rawSock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'warn' }),
        browser: ['Aruthtale', 'Chrome', '1.0.0'],
        printQRInTerminal: false,
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 10000,
        generateHighQualityLinkPreview: true,
        getMessage: async (key) => pollStore.get(`${key.remoteJid}:${key.id}`) || undefined
    });

    currentSock = rawSock;

    rawSock.ev.on('creds.update', saveCreds);

    rawSock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update;
        
        if (qr) {
            log.wa('QR Code generated. Silakan scan:');
            qrcode.generate(qr, { small: true });
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            
            log.error(`🔌 Koneksi terputus (Status: ${statusCode})`);
            
            if (shouldReconnect) {
                reconnectAttempt++;
                // Status 440 = conflict/replaced — need longer delay
                // Also use exponential backoff for repeated failures
                let delay;
                if (statusCode === 440) {
                    delay = Math.min(30000 * reconnectAttempt, 120000); // 30s, 60s, 90s, max 120s
                    log.system(`⚠️ Conflict detected (replaced). Reconnecting in ${delay / 1000}s (attempt ${reconnectAttempt})...`);
                } else {
                    delay = Math.min(5000 * reconnectAttempt, 60000); // 5s, 10s, 15s... max 60s
                    log.system(`🔄 Reconnecting in ${delay / 1000}s (attempt ${reconnectAttempt})...`);
                }
                reconnectTimer = setTimeout(connectToWhatsApp, delay);
            } else {
                log.error('❌ Bot logged out. Hapus folder session_v2 dan scan ulang.');
            }
        } else if (connection === 'open') {
            log.success('WhatsApp berhasil terhubung!');
            reconnectAttempt = 0; // Reset backoff on successful connection
        }
    });

    rawSock.ev.on('messages.upsert', async (m) => {
        if (m.type !== 'notify') return;

        for (const msg of m.messages) {
            try {
                const remoteJid = msg.key.remoteJid;

                // 1. Handle Poll/List Logic
                if (msg.message?.pollCreationMessage || msg.message?.pollCreationMessageV2 || msg.message?.pollCreationMessageV3) {
                    addToPollStore(remoteJid, msg.key.id, msg.message);
                }

                if (msg.message?.pollUpdateMessage) {
                    const pollCreationKey = msg.message.pollUpdateMessage.pollCreationMessageKey;
                    const pollMsg = pollStore.get(`${remoteJid}:${pollCreationKey.id}`);
                    
                    if (pollMsg) {
                        const votes = getAggregateVotesInPollMessage({
                            message: pollMsg,
                            pollUpdates: [{ key: msg.key, update: { pollUpdateMessage: msg.message.pollUpdateMessage } }]
                        }, rawSock.user.id);

                        const selectedOption = votes.find(v => v.voters.length > 0);
                        if (selectedOption) {
                            const cmdMap = { 'Next': '!spotify next', 'Play/Pause': '!spotify play', 'Like': '!spotify like', 'Lyrics': '!spotify lirik' };
                            const cmdText = Object.keys(cmdMap).find(k => selectedOption.name.includes(k)) ? cmdMap[Object.keys(cmdMap).find(k => selectedOption.name.includes(k))] : null;
                            
                            if (cmdText) {
                                await handleMessage(sockProxy, { key: msg.key, message: { conversation: cmdText }, skipRateLimit: true });
                                continue;
                            }
                        }
                    }
                }

                const listResponse = msg.message?.listResponseMessage || msg.message?.buttonsResponseMessage;
                if (listResponse) {
                    const selectedId = listResponse.singleSelectReply?.selectedRowId || listResponse.selectedButtonId;
                    if (selectedId) {
                        await handleMessage(sockProxy, { key: msg.key, message: { conversation: selectedId }, skipRateLimit: true });
                        continue;
                    }
                }

                // 2. Regular Message Processing
                if (!msg.key.fromMe) {
                    await handleMessage(sockProxy, msg);
                }
            } catch (err) {
                log.error(`[Upsert Error] ID: ${msg.key.id} -> ${err.message}`);
            }
        }
    });

    return sockProxy;
};