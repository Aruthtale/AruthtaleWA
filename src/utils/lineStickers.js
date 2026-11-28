import axios from 'axios';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createSticker, createAnimatedSticker } from './sticker.js';
import { mapLimit } from './concurrency.js';
import { log } from './logger.js';

const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

/** Apakah URL ini link pack stiker LINE? */
export const isLinePackUrl = (url = '') =>
    /store\.line\.me\/stickershop\/product\/\d+/i.test(url) || /line\.me\/S\/sticker\/\d+/i.test(url);

/** Ambil product id dari link pack LINE */
export const getLineProductId = (url = '') => {
    const m = url.match(/product\/(\d+)/i) || url.match(/sticker\/(\d+)/i);
    return m ? m[1] : null;
};

const fetchBuffer = async (url) => {
    try {
        const { data } = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: 25000,
            headers: { 'User-Agent': UA }
        });
        return Buffer.from(data);
    } catch {
        return null;
    }
};

/**
 * Ambil SEMUA stiker dari satu pack LINE dan ubah jadi WebP siap kirim.
 * Stiker animasi (APNG) otomatis dikonversi jadi animated WebP.
 *
 * @param {string} productId
 * @param {(info: {index: number, total: number}) => void} [onProgress]
 * @returns {Promise<{packName: string, stickers: Buffer[], animatedCount: number, failed: number, total: number}>}
 */
export const buildLinePack = async (productId, onProgress) => {
    const metaUrl = `https://stickershop.line-scdn.net/stickershop/v1/product/${productId}/iphone/productInfo.meta`;
    const { data: meta } = await axios.get(metaUrl, { timeout: 20000, headers: { 'User-Agent': UA } });

    const list = meta?.stickers || [];
    if (list.length === 0) throw new Error('Daftar stiker tidak ditemukan di pack ini.');

    const total = list.length;
    const packName = meta.title?.en || meta.title?.ja || 'LINE Sticker Pack';

    const stickers = [];
    let animatedCount = 0;
    let failed = 0;
    let done = 0;

    // Paralel 3 (ffmpeg untuk APNG cukup berat, jangan terlalu banyak sekaligus)
    const results = await mapLimit(list, 3, async (sticker, i) => {
        const stickerId = sticker.id;
        let tmpApng = null;

        try {
            // Coba versi animasi dulu (APNG). Kalau bukan APNG, pakai versi statis.
            const animBuf = await fetchBuffer(`https://stickershop.line-scdn.net/stickershop/v1/sticker/${stickerId}/iphone/sticker_animation@2x.png`);
            const isApng = !!(animBuf && animBuf.includes(Buffer.from('acTL')));

            if (isApng) {
                tmpApng = path.join(os.tmpdir(), `line_apng_${stickerId}_${Date.now()}.png`);
                fs.writeFileSync(tmpApng, animBuf);
                const webpPath = await createAnimatedSticker(tmpApng, { apng: true });
                const out = fs.readFileSync(webpPath);
                try { fs.unlinkSync(webpPath); } catch { /* ignore */ }
                return { buffer: out, animated: true };
            }

            const staticBuf = (animBuf && !isApng)
                ? animBuf
                : await fetchBuffer(`https://stickershop.line-scdn.net/stickershop/v1/sticker/${stickerId}/iphone/sticker@2x.png`);
            if (!staticBuf) throw new Error('gambar stiker tidak bisa diunduh');
            return { buffer: await createSticker(staticBuf) };
        } catch (err) {
            log.warn(`LINE sticker ${i + 1}/${total} (${stickerId}) gagal: ${err.message}`);
            return { __error: err };
        } finally {
            if (tmpApng) {
                try { if (fs.existsSync(tmpApng)) fs.unlinkSync(tmpApng); } catch { /* ignore */ }
            }
            done++;
            if (typeof onProgress === 'function') {
                try { onProgress({ index: done, total }); } catch { /* ignore */ }
            }
        }
    });

    for (const r of results) {
        if (!r || r.__error) { failed++; continue; }
        if (r.buffer) {
            stickers.push(r.buffer);
            if (r.animated) animatedCount++;
        }
    }

    return { packName, stickers, animatedCount, failed, total };
};
