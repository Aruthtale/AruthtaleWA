import { settings } from '../config/settings.js';
import { log } from '../utils/logger.js';
import { commandQueue } from './commandQueue.js';
import { authService } from './authService.js';
import { usageService } from './usageService.js';
import { messageCache } from '../utils/messageCache.js';
import { aiHandler } from './aiHandler.js';
import { autoDownloader } from './autoDownloader.js';
import { voiceHandler } from './voiceHandler.js';
import fs from 'fs';

// Digunakan untuk mengunci sesi chat aktif agar menghindari balasan AI ganda (Race Condition)
const messageQueue = new Map();
const MEDIA_URL_REGEX = /https?:\/\/(www\.)?(tiktok\.com|youtube\.com|youtu\.be|instagram\.com|twitter\.com|x\.com|facebook\.com)\/[^\s]+/i;

export const handleMessage = async (sock, m) => {
    const remoteJid = m.key.remoteJid;
    const msgId = m.key.id;

    if (m.key.fromMe) return;
    if (messageCache.has(msgId)) return;
    messageCache.add(msgId);

    const realSender = m.key.participant || m.key.remoteJid;
    const senderNumber = realSender.split('@')[0];
    const isOwner = senderNumber === settings.ownerNumber;

    let messageText = (m.message?.conversation || m.message?.extendedTextMessage?.text || m.message?.imageMessage?.caption || m.message?.videoMessage?.caption || '').trim();

    // Voice Handler
    if (m.message?.audioMessage) {
        return await voiceHandler.handle(sock, m, remoteJid, senderNumber, isOwner);
    }

    if (!messageText) return;

    // Rate Limiter
    if (!global.userCooldowns) global.userCooldowns = new Map();
    const lastMsgTime = global.userCooldowns.get(senderNumber) || 0;
    if (!m.skipRateLimit && !isOwner && (Date.now() - lastMsgTime < 3000)) return;
    if (!m.skipRateLimit) global.userCooldowns.set(senderNumber, Date.now());

    // ============================================================
    // 👑 OWNER: Langsung chat tanpa prefix
    // ============================================================
    if (isOwner && !messageText.startsWith(settings.prefix)) {
        // Skip jika ini trigger dari poll/list response
        if (m.skipRateLimit) return;

        // Check apakah pesan adalah URL media untuk auto-download
        const mediaMatch = messageText.match(MEDIA_URL_REGEX);
        if (mediaMatch) {
            log.info(`[DEBUG] Owner Media detected: "${mediaMatch[0]}"`);
            global.lastCommandProcessed = Date.now();
            await autoDownloader.handle(sock, m, remoteJid, mediaMatch[0], senderNumber);
            return;
        }

        // Natural language: "buka <url/aplikasi>" → !sys open
        const bukaMatch = messageText.match(/^(buka|open|launch)\s+(.+)$/i);
        if (bukaMatch) {
            log.info(`[DEBUG] Owner "buka" detected: "${bukaMatch[2]}"`);
            global.lastCommandProcessed = Date.now();
            const sysCmd = `${settings.prefix}sys open ${bukaMatch[2].trim()}`;
            await commandQueue.push(sock, m, sysCmd);
            return;
        }

        // Natural language: "apa yang sedang dibuka" / "cek aplikasi" / "lihat apps"
        const appsMatch = messageText.match(
            /(apa.*buka|apa.*jalan|apa.*running|cek.*app|lihat.*app|app.*mana|aplikasi.*mana|sedang.*buka|yang.*terbuka)/i
        );
        if (appsMatch) {
            log.info(`[DEBUG] Owner "apps" detected: "${messageText}"`);
            global.lastCommandProcessed = Date.now();
            const sysCmd = `${settings.prefix}sys apps`;
            await commandQueue.push(sock, m, sysCmd);
            return;
        }

        // Owner chat langsung → AI Handler
        if (messageQueue.get(remoteJid)) {
            log.info(`[DEBUG] Owner chat skipped: Channel ${remoteJid} is busy`);
            return;
        }

        messageQueue.set(remoteJid, true);
        try {
            const { memoryService } = await import('./memory.js');
            const history = await memoryService.getHistory(remoteJid, messageText);
            await aiHandler.processChat(sock, m, senderNumber, messageText, true, true, history);
        } catch (aiError) {
            log.error(`[Error] Owner chat AI Handler failed:`, aiError.message);
        } finally {
            messageQueue.delete(remoteJid);
        }
        return;
    }

    const isAuthorized = await authService.isAuthorized(senderNumber);

    // Media Pattern Matching (untuk authorized user)
    const mediaMatch = messageText.match(MEDIA_URL_REGEX);

    // ============================================================
    // ⚡ COMMAND PROCESSING (prefix !)
    // ============================================================
    if (messageText.startsWith(settings.prefix)) {
        log.info(`[DEBUG] Command detected: "${messageText}"`);
        global.lastCommandProcessed = Date.now();
        await commandQueue.push(sock, m, messageText);
        return;
    }

    // ============================================================
    // 📂 MEDIA AUTO DOWNLOADER
    // ============================================================
    if (mediaMatch && (isOwner || isAuthorized)) {
        log.info(`[DEBUG] Media detected: "${mediaMatch[0]}"`);
        global.lastCommandProcessed = Date.now();
        await autoDownloader.handle(sock, m, remoteJid, mediaMatch[0], senderNumber);
        return;
    }

    // ============================================================
    // 🤖 AI CHAT INTERACTION (untuk authorized user via mention/name)
    // ============================================================
    if (isOwner || isAuthorized) {
        const botName = settings.botName.toLowerCase();
        const mentionedJids = m.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
        const isMentioned = mentionedJids.includes(sock.user.id.split(':')[0] + '@s.whatsapp.net');
        const calledByName = messageText.toLowerCase().includes(botName);

        if (isMentioned || calledByName) {
            if (messageQueue.get(remoteJid)) {
                log.info(`[DEBUG] AI check skipped: Channel ${remoteJid} is busy`);
                return;
            }

            // Paranoid check
            const timeSinceLastCommand = Date.now() - (global.lastCommandProcessed || 0);
            if (timeSinceLastCommand < 5000) {
                log.info(`[DEBUG] AI check skipped: Too close to previous command (${timeSinceLastCommand}ms)`);
                return;
            }

            log.info(`[DEBUG] AI triggered: isMentioned=${isMentioned}, calledByName=${calledByName}`);
            messageQueue.set(remoteJid, true);

            try {
                const { memoryService } = await import('./memory.js');
                const history = await memoryService.getHistory(remoteJid, messageText);
                await aiHandler.processChat(sock, m, senderNumber, messageText, isOwner, isAuthorized, history);
            } catch (aiError) {
                log.error(`[Error] AI Handler error:`, aiError.message);
            } finally {
                messageQueue.delete(remoteJid);
            }
        }
    }
};
