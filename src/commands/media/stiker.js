import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { createSticker, createAnimatedSticker, createStickerSound, extractVideoFrame } from '../../utils/sticker.js';
import { buildLinePack, isLinePackUrl, getLineProductId } from '../../utils/lineStickers.js';
import { buildTelegramPack, isTelegramPackUrl, getTelegramSetName, getTelegramToken } from '../../utils/telegramStickers.js';
import { downloaderService } from '../../workers/downloader.js';
import { log } from '../../utils/logger.js';
import axios from 'axios';
import * as cheerio from 'cheerio';
import fs from 'fs';
import os from 'os';
import path from 'path';

export const help = `✨ *Bantuan !stiker* — satu perintah untuk semua

Bot otomatis mendeteksi sumbernya, kamu tidak perlu pilih command lain.

*Cara pakai:*
1. Balas/kirim gambar atau video dengan caption \`!stiker\`
2. Link gambar langsung → stiker diam
3. Link video (TikTok/IG/reels/YouTube) → stiker bergerak; audio ikut otomatis kalau ada
4. Video dengan audio → stiker bersuara (maks 30 detik)
5. Link Pinterest (pin.it / pinterest.com/pin/...) → otomatis foto atau video
6. Link pack LINE (store.line.me/stickershop/product/...) → *seluruh pack* dikirim,
   stiker animasi LINE tetap bergerak
7. Link pack Telegram (t.me/addstickers/...) → seluruh pack (butuh TELEGRAM_BOT_TOKEN di .env)

*Opsional:*
- \`!stiker --anim <link>\` → paksa jadi stiker bergerak
- \`!stiker --static <link>\` → paksa jadi stiker diam (ambil 1 frame)

*Syarat:* Authorized users only. Media max 5MB.`;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

/**
 * Kirim stiker dengan 1x retry. WhatsApp kadang menolak kiriman beruntun
 * (rate limit sementara); tanpa retry, stiker ke-N hilang begitu saja.
 */
const sendSticker = async (sock, jid, buffer, tries = 2) => {
    for (let i = 1; i <= tries; i++) {
        try {
            await sock.sendMessage(jid, { sticker: buffer });
            return true;
        } catch (e) {
            log.warn(`Kirim stiker gagal (percobaan ${i}/${tries}): ${e.message}`);
            if (i < tries) await sleep(1500);
        }
    }
    return false;
};

/**
 * Ambil objek media (image/video/document) dari pesan langsung atau pesan yang di-quote.
 */
const pickMedia = (msg) => {
    if (!msg) return null;
    const quoted = msg.extendedTextMessage?.contextInfo?.quotedMessage
        || msg.imageMessage?.contextInfo?.quotedMessage
        || msg.videoMessage?.contextInfo?.quotedMessage
        || null;

    const direct = msg.imageMessage || msg.videoMessage || msg.documentMessage || null;
    if (direct) return { media: direct, quoted: null };
    if (quoted) {
        const q = quoted.imageMessage || quoted.videoMessage || quoted.documentMessage || null;
        if (q) return { media: q, quoted };
    }
    return null;
};

/** Buffer → stiker (statis atau animasi) */
const toSticker = async (buffer, { animated = false, ext = 'mp4' } = {}) => {
    const isVideoLike = /^(mp4|webm|mov|mkv)$/i.test(ext)
        || (buffer.length > 12 && buffer.slice(4, 8).toString() === 'ftyp');

    // Jaring pengaman: gambar diam tidak bisa jadi stiker bergerak
    if (animated && !isVideoLike && !/^gif$/i.test(ext)) {
        return await createSticker(buffer);
    }

    if (!animated) {
        // Mode statis dari video: ambil frame pertama dulu (sharp tidak bisa baca mp4)
        if (isVideoLike) {
            const tmp = path.join(os.tmpdir(), `stiker_static_${Date.now()}.${ext || 'mp4'}`);
            fs.writeFileSync(tmp, buffer);
            let framePath = null;
            try {
                framePath = await extractVideoFrame(tmp);
                return await createSticker(fs.readFileSync(framePath));
            } finally {
                try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
                try { if (framePath && fs.existsSync(framePath)) fs.unlinkSync(framePath); } catch { /* ignore */ }
            }
        }
        return await createSticker(buffer);
    }

    const tmp = path.join(os.tmpdir(), `stiker_src_${Date.now()}.${ext}`);
    fs.writeFileSync(tmp, buffer);
    try {
        const webpPath = await createAnimatedSticker(tmp);
        const out = fs.readFileSync(webpPath);
        try { fs.unlinkSync(webpPath); } catch { /* ignore */ }
        return out;
    } finally {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
};

/**
 * Ambil audio dari buffer video untuk sound sticker. Gagal audio tidak menggagalkan stiker.
 * @param {Buffer} buffer
 * @param {string} ext
 * @returns {Promise<Buffer|null>}
 */
const extractSoundFromBuffer = async (buffer, ext = 'mp4') => {
    const tmp = path.join(os.tmpdir(), `stiker_sound_src_${Date.now()}.${ext}`);
    let soundPath = null;
    try {
        fs.writeFileSync(tmp, buffer);
        soundPath = await createStickerSound(tmp);
        return soundPath ? fs.readFileSync(soundPath) : null;
    } catch (error) {
        log.warn(`Ekstrak audio stiker gagal: ${error.message}`);
        return null;
    } finally {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
        try { if (soundPath && fs.existsSync(soundPath)) fs.unlinkSync(soundPath); } catch { /* ignore */ }
    }
};

/**
 * Kalau URL bukan file media langsung (halaman IG/TikTok/Pinterest), cari file aslinya.
 * @returns {Promise<{kind: 'image'|'video'|'images', urls?: string[], filePath?: string, tempDir?: string}>}
 */
const resolvePageUrl = async (url) => {
    // 1. Pinterest: pin video TIDAK punya meta og:video (cuma og:image = poster),
    //    file videonya ada di JSON "video_list" sebagai *.mp4 di v1.pinimg.com.
    if (/pin\.it|pinterest\.com/i.test(url)) {
        try {
            const { data: html } = await axios.get(url, {
                headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
                timeout: 25000
            });
            const raw = String(html);
            const $ = cheerio.load(raw);

            const ogVideo = $('meta[property="og:video"]').attr('content')
                || $('meta[property="og:video:secure_url"]').attr('content');

            // Kumpulkan semua kandidat mp4 dari video_list (escape "\/" di JSON)
            const mp4s = [...new Set(
                (raw.match(/https:\\?\/\\?\/v1\.pinimg\.com\\?\/videos\\?\/[^"'\\\s]+?\.mp4/g) || [])
                    .map((u) => u.replace(/\\\//g, '/'))
            )].sort((a, b) => {
                const res = (s) => parseInt((s.match(/_(\d+)w\.mp4/i) || [0, 0])[1], 10) || 0;
                return res(b) - res(a);   // resolusi terbesar dulu
            });

            const videoUrl = ogVideo || mp4s[0];
            if (videoUrl) {
                log.info(`Pinterest: video terdeteksi (${mp4s.length} kandidat)`);
                return { kind: 'video', remote: true, urls: [videoUrl] };
            }

            const ogImage = $('meta[property="og:image"]').attr('content');
            if (ogImage) return { kind: 'image', remote: true, urls: [ogImage] };
        } catch (e) {
            log.warn(`Pinterest scrape gagal: ${e.message}`);
        }
    }

    // 2. Coba ambil FOTO dulu (slideshow TikTok, carousel IG, dsb)
    try {
        const { images, tempDir } = await downloaderService.downloadImages(url, 'sticker');
        if (images && images.length > 0) return { kind: 'images', urls: images, tempDir };
    } catch (e) {
        log.info(`Tidak ada foto di link (${e.message.slice(0, 80)}), coba video...`);
    }

    // 3. Kalau bukan foto, ambil VIDEO
    const { files, tempDir } = await downloaderService.download(url);
    if (!files || files.length === 0) throw new Error('Tidak ada foto/video yang bisa diambil dari link itu.');
    return { kind: 'video', filePath: files[0].filePath, tempDir };
};

export default async (sock, m, args) => {
    const remoteJid = m.key.remoteJid;
    const cleanups = [];   // fungsi pembersih (temp file / temp dir)
    let progressTimer = null;

    try {
        log.wa(`Processing sticker for: ${remoteJid}`);

        // --- Flag opsional ---
        const flags = new Set(args.filter(a => String(a).startsWith('--')).map(a => a.toLowerCase()));
        const forceAnim = flags.has('--anim');
        const forceStatic = flags.has('--static');
        const urlArg = args.find(a => /https?:\/\//i.test(a));

        // ============ 1. LINK PACK LINE ============
        if (urlArg && (isLinePackUrl(urlArg) || flags.has('--line'))) {
            const productId = getLineProductId(urlArg);
            if (!productId) throw new Error('ID pack LINE tidak ditemukan di link.');

            const pack = await buildLinePack(productId);

            const gap = pack.stickers.length > 20 ? 400 : 150;
            let sent = 0;
            for (const buf of pack.stickers) {
                if (await sendSticker(sock, remoteJid, buf)) sent++;
                await sleep(gap);
            }

            await sock.sendMessage(remoteJid, {
                text: `✨ *Selesai!* ${sent}/${pack.total} stiker dari pack *${pack.packName}* terkirim`
                    + `${pack.animatedCount ? ` (${pack.animatedCount} animasi)` : ''}`
                    + `${pack.failed ? `, ${pack.failed} gagal diproses` : ''}.`
            }, { quoted: m });
            return;
        }

        // ============ 1b. LINK PACK TELEGRAM ============
        if (urlArg && (isTelegramPackUrl(urlArg) || flags.has('--tg'))) {
            const setName = getTelegramSetName(urlArg);
            if (!setName) throw new Error('Nama set Telegram tidak ditemukan di link.');

            if (!getTelegramToken()) {
                throw new Error(
                    'Pack stiker Telegram butuh *TELEGRAM_BOT_TOKEN* (gratis, sekali set).\n\n'
                    + '1. Buka @BotFather di Telegram\n'
                    + '2. Ketik /newbot → ikuti instruksi → salin token\n'
                    + '3. Tambahkan di `.env`: `TELEGRAM_BOT_TOKEN=123456:ABC...`\n'
                    + '4. `systemctl --user restart arverz`'
                );
            }

            const pack = await buildTelegramPack(setName);

            const gap = pack.stickers.length > 20 ? 400 : 150;
            let sent = 0;
            for (const buf of pack.stickers) {
                if (await sendSticker(sock, remoteJid, buf)) sent++;
                await sleep(gap);
            }

            const notes = [];
            if (pack.animatedCount) notes.push(`${pack.animatedCount} animasi`);
            if (pack.lottieStatic) notes.push(`${pack.lottieStatic} Lottie jadi diam (thumbnail)`);
            if (pack.skipped) notes.push(`${pack.skipped} dilewati`);
            if (pack.failed) notes.push(`${pack.failed} gagal`);

            await sock.sendMessage(remoteJid, {
                text: `✨ *Selesai!* ${sent}/${pack.total} stiker dari pack *${pack.packName}* terkirim`
                    + `${notes.length ? ` (${notes.join(', ')})` : ''}.`
            }, { quoted: m });
            return;
        }

        // ============ 2. LINK / MEDIA ============
        const sources = []; // {buffer, animated, ext}

        if (urlArg) {
            log.wa(`Handling URL for sticker: ${urlArg}`);

            // 2a. File media langsung (berakhiran ekstensi gambar/video)?
            const looksDirect = /\.(jpe?g|png|webp|gif|mp4|webm|mov|mkv)(\?|$)/i.test(urlArg);

            if (looksDirect) {
                const res = await axios.get(urlArg, {
                    responseType: 'arraybuffer',
                    maxContentLength: 25 * 1024 * 1024,
                    headers: { 'User-Agent': UA },
                    timeout: 30000
                });
                const ct = String(res.headers['content-type'] || '');
                const buf = Buffer.from(res.data);
                if (ct.includes('text/html')) throw new Error('Link itu halaman web, bukan file gambar/video langsung.');
                const isVid = ct.startsWith('video/') || /\.(mp4|webm|mov|mkv|gif)(\?|$)/i.test(urlArg);
                // --anim hanya berlaku kalau sumbernya memang video/gif.
                // Gambar diam tidak bisa dibuat bergerak.
                sources.push({
                    buffer: buf,
                    animated: !forceStatic && isVid,
                    ext: /\.gif(\?|$)/i.test(urlArg) ? 'gif' : (isVid ? 'mp4' : 'jpg')
                });
            } else {
                // 2b. Halaman web (Pinterest/IG/TikTok/LINE non-pack) → cari file asli
                // (tanpa pesan status: user minta bot tidak berisik saat sukses)
                const resolved = await resolvePageUrl(urlArg);
                if (resolved.tempDir) cleanups.push(() => downloaderService.cleanup(resolved.tempDir));

                if (resolved.kind === 'video') {
                    const buf = resolved.remote
                        ? Buffer.from((await axios.get(resolved.urls[0], { responseType: 'arraybuffer', headers: { 'User-Agent': UA }, timeout: 30000, maxContentLength: 25 * 1024 * 1024 })).data)
                        : fs.readFileSync(resolved.filePath);
                    sources.push({ buffer: buf, animated: !forceStatic, ext: 'mp4' });
                } else {
                    // image / images (bisa berupa URL remote hasil scrape, atau file lokal hasil downloader)
                    for (const item of resolved.urls) {
                        const buf = resolved.remote
                            ? Buffer.from((await axios.get(item, { responseType: 'arraybuffer', headers: { 'User-Agent': UA }, timeout: 30000, maxContentLength: 25 * 1024 * 1024 })).data)
                            : fs.readFileSync(item);
                        sources.push({ buffer: buf, animated: false, ext: 'jpg' });
                    }
                }
            }
        } else {
            // 2c. Media dari pesan (langsung atau di-quote)
            const picked = pickMedia(m.message);
            if (!picked) {
                return await sock.sendMessage(remoteJid, {
                    text: '❌ Balas gambar/video, atau kirim link.\nContoh: `!stiker https://pin.it/xxxx`'
                }, { quoted: m });
            }

            const { media, quoted } = picked;
            const isVideo = !!(media.videoMessage || media.mimetype?.startsWith('video/') || media.mimetype === 'image/gif');

            const buffer = await downloadMediaMessage(
                quoted ? { key: m.key, message: quoted } : m,
                'buffer',
                {},
                { logger: log, reuploadRequest: sock.updateMediaMessage }
            );
            if (!buffer || buffer.length === 0) throw new Error('Gagal mendapatkan media.');

            sources.push({
                buffer,
                animated: !forceStatic && isVideo,
                ext: media.mimetype === 'image/gif' ? 'gif' : (isVideo ? 'mp4' : 'jpg')
            });
        }

        // ============ 3. KONVERSI & KIRIM ============
        // Sengaja TANPA pesan status ("menganalisis", "membuat stiker bergerak", dsb).
        // Pesan hanya dikirim kalau gagal (catch) — sesuai permintaan: jangan berisik saat sukses.
        if (sources.length === 0) throw new Error('Tidak ada media yang bisa diproses.');

        let sent = 0;
        for (let i = 0; i < sources.length; i++) {
            try {
                const sticker = await toSticker(sources[i].buffer, {
                    animated: sources[i].animated,
                    ext: sources[i].ext
                });
                const sound = sources[i].animated && sources[i].ext !== 'gif'
                    ? await extractSoundFromBuffer(sources[i].buffer, sources[i].ext)
                    : null;
                await sock.sendMessage(remoteJid, sound ? { sticker, sound } : { sticker });
                sent++;
                if (sources.length > 1) await sleep(400);
            } catch (e) {
                log.warn(`Stiker ${i + 1}/${sources.length} gagal: ${e.message}`);
            }
        }

        if (sent === 0) throw new Error('Semua media gagal dikonversi jadi stiker.');
        if (sent < sources.length) {
            await sock.sendMessage(remoteJid, {
                text: `⚠️ ${sent}/${sources.length} stiker terkirim, sisanya gagal.`
            }, { quoted: m });
        }

    } catch (error) {
        log.error('Sticker creation error:', error.message);
        await sock.sendMessage(remoteJid, { text: `❌ Gagal membuat stiker: ${error.message}` }, { quoted: m });
    } finally {
        if (progressTimer) clearInterval(progressTimer);
        for (const fn of cleanups) {
            try { fn(); } catch { /* ignore */ }
        }
    }
};
