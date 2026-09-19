import { exec } from 'child_process';
import { promisify } from 'util';
import { log } from '../../utils/logger.js';

const execAsync = promisify(exec);

export default async (sock, m, args) => {
    if (!args[0]) {
        return await sock.sendMessage(m.key.remoteJid, { text: '⚠️ Format salah. Gunakan: *!sys kill <nama_aplikasi>* atau *!kill <nama_aplikasi>*' }, { quoted: m });
    }

    const processName = args.join(' ').trim();
    
    // Cegah command injection
    if (/[^a-zA-Z0-9_.-]/.test(processName)) {
        return await sock.sendMessage(m.key.remoteJid, { text: '⚠️ Nama proses mengandung karakter tidak valid.' }, { quoted: m });
    }

    try {
        log.system(`Mencoba menghentikan proses: ${processName}`);
        await execAsync(`pkill -f -i "${processName}"`);
        await sock.sendMessage(m.key.remoteJid, { text: `✅ Proses *${processName}* telah dihentikan.` }, { quoted: m });
    } catch (error) {
        log.error(`Gagal menghentikan ${processName}:`, error.message);
        await sock.sendMessage(m.key.remoteJid, { text: `❌ Gagal menghentikan *${processName}*. Mungkin proses tidak ditemukan.` }, { quoted: m });
    }
};
