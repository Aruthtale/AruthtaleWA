import { igFollowService } from '../../services/igFollowService.js';
import { react } from '../../utils/react.js';
import { log } from '../../utils/logger.js';

export const help =
    '*📸 IG Follow Check (Owner)*\n\n' +
    '• `!igcheck` — laporan lengkap\n' +
    '• `!igcheck unfollowers` — yang unfollow tapi kamu masih follow\n' +
    '• `!igcheck stats` — angka ringkas\n\n' +
    '_Setup: login instagram.com di browser → export cookies → `config/credentials/ig_cookies.txt`_';

export default async (sock, m, args) => {
    const remoteJid = m.key.remoteJid;
    const sub = args[0]?.toLowerCase();

    if (!igFollowService.sessionReady()) {
        return sock.sendMessage(remoteJid, {
            text:
                '❌ *Cookies IG belum ada.*\n\n' +
                '1. Login di *instagram.com* (Chrome/Firefox)\n' +
                '2. Export cookies (extension *Get cookies.txt LOCALLY*)\n' +
                '3. Simpan ke `config/credentials/ig_cookies.txt`\n' +
                '4. Set `IG_USERNAME=Aruthtale` di `.env`\n' +
                '5. Coba lagi `!igcheck`',
        }, { quoted: m });
    }

    try {
        await react(sock, m, '📸');

        const mode = ['unfollowers', 'stats'].includes(sub) ? sub : 'full';
        const result = await igFollowService.runCheck({ notify: false });

        if (result.skipped) {
            return sock.sendMessage(remoteJid, {
                text: '⏳ Cek IG sedang berjalan. Tunggu sebentar.',
            }, { quoted: m });
        }

        await react(sock, m, '✅');
        return sock.sendMessage(remoteJid, {
            text: igFollowService.buildReport(result, mode),
        }, { quoted: m });
    } catch (err) {
        log.error('[igcheck]', err.message);
        return sock.sendMessage(remoteJid, {
            text: `❌ Gagal cek IG: ${err.message}`,
        }, { quoted: m });
    }
};
