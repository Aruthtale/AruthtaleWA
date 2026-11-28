import { downloaderService } from '../../workers/downloader.js';
import { log } from '../../utils/logger.js';

export const help = `📸 *Bantuan !img*

Ambil semua FOTO dari sebuah postingan (slideshow TikTok, carousel Instagram, gallery, dll).

*Format:* \`!img [url]\`
*Contoh:* \`!img https://vt.tiktok.com/xxxxx\`

*Catatan:*
- Instagram & beberapa platform wajib login → butuh cookie di \`cookies.txt\`.
- Kalau isinya video, pakai \`!dl\` bukan \`!img\`.`;

export default async (sock, m, args) => {
    const remoteJid = m.key.remoteJid;
    const url = args[0];

    if (!url || !/^https?:\/\//i.test(url)) {
        return await sock.sendMessage(remoteJid, {
            text: '❌ Mana link gambarnya, Bos?\nFormat: *!img <url>*\nContoh: *!img https://vt.tiktok.com/xxxxx*'
        }, { quoted: m });
    }

    const isInstagram = /instagram\.com|instagr\.am/i.test(url);
    let tempDir = null;

    try {
        log.wa(`Image extraction request for: ${url}`);
        await sock.sendMessage(remoteJid, {
            text: `📸 *Mengambil gambar...*\nSedang mengumpulkan foto dari link tersebut.`
        }, { quoted: m });

        const senderNumber = remoteJid.split('@')[0];
        const result = await downloaderService.downloadImages(url, senderNumber);
        const { images } = result;
        tempDir = result.tempDir;

        if (!images || images.length === 0) {
            const hint = isInstagram ? '\n\n💡 Kalau link ini isinya video, pakai *!dl*.' : '';
            return await sock.sendMessage(remoteJid, {
                text: `❌ Tidak ada foto di link itu. Mungkin isinya video, bukan slideshow/carousel.${hint}`
            }, { quoted: m });
        }

        await sock.sendMessage(remoteJid, {
            text: `✅ Ketemu *${images.length}* gambar. Mengirim...`
        }, { quoted: m });

        let sent = 0;
        for (const imgPath of images) {
            try {
                await sock.sendMessage(remoteJid, {
                    image: { url: imgPath },
                    caption: images.length > 1 ? `🖼️ ${sent + 1}/${images.length}` : '🖼️ Aruthtale Image Service'
                });
                sent++;
                // Jeda supaya tidak dianggap spam
                await new Promise(resolve => setTimeout(resolve, 500));
            } catch (sendErr) {
                log.warn(`Gagal kirim gambar ${sent + 1}/${images.length}: ${sendErr.message}`);
            }
        }

        if (sent < images.length) {
            await sock.sendMessage(remoteJid, {
                text: `⚠️ ${sent}/${images.length} gambar terkirim. Sisanya gagal (mungkin ukuran terlalu besar).`
            });
        }
    } catch (error) {
        log.error('Image command error:', error.message);
        let msg = error.message || 'Gagal mengambil gambar.';
        if (isInstagram && /login|sessionid|cookies/i.test(msg)) {
            msg += '\n\n💡 Cara pakai IG: export cookies `instagram.com` dari browser (extension "Get cookies.txt") → simpan ke `cookies.txt` di folder bot → `systemctl --user restart arverz`.';
        }
        await sock.sendMessage(remoteJid, { text: msg }, { quoted: m });
    } finally {
        if (tempDir) {
            try { downloaderService.cleanup(tempDir); } catch { /* ignore */ }
        }
    }
};
