import path from 'path';
import fs from 'fs';
import { settings } from '../config/settings.js';
import { log } from '../utils/logger.js';
import { auditLogger } from '../utils/auditLogger.js';
import { authService } from './authService.js';
import { usageService } from './usageService.js';

const commands = new Map();
const cooldowns = new Map();

const COOLDOWN_MAP = {
    'dl': 20000,
    'img': 20000,
    'mp3': 20000,
    'stiker': 5000,
    'removebg': 30000,
    'cctv': 2000,
    'auth': 2000,
    'menu': 1000
};

/** Muat ulang semua command dari src/commands secara rekursif. */
const loadCommands = (dir) => {
    for (const file of fs.readdirSync(dir)) {
        const fullPath = path.join(dir, file);
        if (fs.statSync(fullPath).isDirectory()) {
            loadCommands(fullPath);
        } else if (file.endsWith('.js')) {
            commands.set(path.basename(file, '.js').toLowerCase(), fullPath);
        }
    }
};

const COMMANDS_DIR = path.resolve('src/commands');
loadCommands(COMMANDS_DIR);
log.system(`Loaded ${commands.size} commands.`);

export const reloadCommands = () => {
    commands.clear();
    loadCommands(COMMANDS_DIR);
    log.system('Command registry refreshed.');
};

/**
 * Routing command: cek alias, akses, cooldown, lalu eksekusi modul command.
 * @param {object} sock Socket WhatsApp aktif.
 * @param {object} m Pesan masuk.
 * @param {string} text Teks pesan lengkap dengan prefix.
 */
export const routeCommand = async (sock, m, text) => {
    const args = text.slice(settings.prefix.length).trim().split(/ +/);
    const commandName = args.shift().toLowerCase();
    const remoteJid = m.key.remoteJid;
    const realSender = m.key.participant || remoteJid;
    const senderNumber = realSender.split('@')[0];

    const altNumbers = [
        m.key.participantPn,
        m.key.senderPn,
        m.key.participantLid,
        m.key.senderLid,
        m.key.remoteJidAlt
    ]
        .filter(Boolean)
        .map((jid) => String(jid).split('@')[0])
        .filter((number, index, all) => number && number !== senderNumber && all.indexOf(number) === index);

    const aliases = {
        'help': 'menu',
        'sticker': 'stiker'
    };
    const targetCommand = aliases[commandName] || commandName;

    const isHelp = args.includes('--help') || args.includes('-h');
    const commandPath = commands.get(targetCommand);
    if (!commandPath) {
        await sock.sendMessage(remoteJid, {
            text: `❌ Perintah *!${commandName}* tidak ditemukan.\n\nKetik *!menu* untuk melihat fitur.`
        }, { quoted: m });
        return;
    }

    const isOwner = senderNumber === settings.ownerNumber || altNumbers.includes(settings.ownerNumber);
    let isAuthorized = await authService.isAuthorized(senderNumber);
    if (!isAuthorized) {
        for (const alt of altNumbers) {
            if (await authService.isAuthorized(alt)) {
                isAuthorized = true;
                break;
            }
        }
    }

    m.isOwner = isOwner;
    m.isAuthorized = isAuthorized;

    const authorizedCommands = ['auth', 'stiker', 'removebg', 'mp3'];
    const publicCommands = ['dl', 'img', 'menu', 'help'];
    const isPublic = publicCommands.includes(targetCommand);
    const isAuthorizedCommand = authorizedCommands.includes(targetCommand);

    if (!isPublic && !isOwner) {
        if (isAuthorizedCommand && !isAuthorized) {
            return await sock.sendMessage(remoteJid, {
                text: '🛡️ Fitur ini khusus untuk *User Terverifikasi*.'
            }, { quoted: m });
        }
        if (!isAuthorizedCommand) {
            return await sock.sendMessage(remoteJid, {
                text: '🔒 Fitur ini khusus untuk *Owner Aruthtale*.'
            }, { quoted: m });
        }
    }

    const cooldownTime = COOLDOWN_MAP[targetCommand] || 2000;
    const cooldownKey = `${senderNumber}:${targetCommand}`;
    const lastUsed = cooldowns.get(cooldownKey) || 0;
    const now = Date.now();
    if (now - lastUsed < cooldownTime) {
        const remaining = Math.ceil((cooldownTime - (now - lastUsed)) / 1000);
        return await sock.sendMessage(remoteJid, {
            text: `⏳ Tunggu *${remaining} detik* lagi untuk !${commandName}.`
        }, { quoted: m });
    }

    try {
        const version = global.commandVersion || 1;
        const command = await import(`${commandPath}?v=${version}`);

        if (isHelp && command.help) {
            return await sock.sendMessage(remoteJid, { text: command.help }, { quoted: m });
        }

        await command.default(sock, m, args);

        cooldowns.set(cooldownKey, now);
        await usageService.logUsage(senderNumber, 'COMMAND', 1);
        await auditLogger.logAction({ user: remoteJid, command: targetCommand, args, status: 'success' });
    } catch (error) {
        log.error(`Execution error for !${commandName}:`, error.message);
        await sock.sendMessage(remoteJid, {
            text: `❌ Gagal menjalankan !${commandName}: ${error.message}`
        }, { quoted: m });
        await auditLogger.logAction({
            user: remoteJid,
            command: targetCommand,
            args,
            status: 'failed',
            error: error.message
        });
    }
};
