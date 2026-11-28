import axios from 'axios';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createSticker, createAnimatedSticker } from './sticker.js';
import { log } from './logger.js';

/** Apakah URL ini link pack stiker Telegram? */
export const isTelegramPackUrl = (url = '') =>
    /(?:t\.me|telegram\.me|telegram\.dog)\/addstickers\/[A-Za-z0-9_]+/i.test(url);

/** Ambil nama set dari link pack Telegram */
export const getTelegramSetName = (url = '') => {
    const m = url.match(/addstickers\/([A-Za-z0-9_]+)/i);
    return m ? m[1] : null;
};

/** Token bot Telegram (wajib untuk Telegram Bot API) */
export const getTelegramToken = () => (process.env.TELEGRAM_BOT_TOKEN || '').trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Ulangi sebuah operasi async (network) beberapa kali dengan backoff.
 * Telegram kadang tidak membalas 429 tapi menggantung request (timeout),
 * jadi timeout juga harus di-retry, bukan cuma status 429.
 */
const withRetry = async (fn, label, tries = 3) => {
    let lastErr;
    for (let i = 1; i <= tries; i++) {
        try {
            return await fn();
        } catch (err) {
            lastErr = err;
            const msg = err?.message || String(err);
            log.warn(`${label} gagal (${i}/${tries}): ${msg}`);
            if (i < tries) await sleep(1500 * i);
        }
    }
    throw lastErr;
};

/**
 * Panggil Bot API + tangani rate limit (429 "Too Many Requests: retry after N").
 * Telegram membatasi jumlah request; tanpa retry, unduhan stiker ke-N gagal semua
 * (pernah kejadian: 13/40 terkirim, 27 gagal karena 429).
 */
const api = async (token, method, params = {}, attempt = 1) => {
    const res = await axios.get(`https://api.telegram.org/bot${token}/${method}`, {
        params,
        timeout: 45000,
        validateStatus: () => true
    });

    if (res.status === 429 && attempt <= 4) {
        const retryAfter = Number(res.data?.parameters?.retry_after) || 3;
        const wait = retryAfter * 1000 + 500;
        log.warn(`Telegram 429 (${method}), tunggu ${(wait / 1000).toFixed(1)}s lalu coba lagi (${attempt}/4)`);
        await sleep(wait);
        return api(token, method, params, attempt + 1);
    }
    return res;
};

const downloadFile = async (token, filePath, attempt = 1) => {
    const res = await axios.get(`https://api.telegram.org/file/bot${token}/${filePath}`, {
        responseType: 'arraybuffer',
        timeout: 45000,
        maxContentLength: 30 * 1024 * 1024,
        validateStatus: () => true
    });

    if (res.status === 429 && attempt <= 4) {
        const retryAfter = Number(res.data?.parameters?.retry_after) || 3;
        await sleep(retryAfter * 1000 + 500);
        return downloadFile(token, filePath, attempt + 1);
    }
    return Buffer.from(res.data);
};

/**
 * Ambil seluruh stiker dari satu set Telegram lewat Bot API, lalu konversi ke WebP.
 *
 * Catatan: Telegram Bot API WAJIB pakai token bot (gratis dari @BotFather).
 * Tanpa token, t.me/addstickers hanya mengirim halaman HTML tanpa URL file stiker.
 *
 * @param {string} setName
 * @param {{onProgress?: (i: {index: number, total: number}) => void}} [opts]
 * @returns {Promise<{packName: string, stickers: Buffer[], animatedCount: number, lottieStatic: number, skipped: number, failed: number, total: number}>}
 */
export const buildTelegramPack = async (setName, opts = {}) => {
    const token = getTelegramToken();
    if (!token) {
        throw new Error(
            'Sticker pack Telegram butuh *TELEGRAM_BOT_TOKEN*.\n'
            + 'Cara cepat: buka @BotFather di Telegram → /newbot → salin token → '
            + 'tambahkan baris `TELEGRAM_BOT_TOKEN=...` di `.env` → restart bot.'
        );
    }

    const res = await api(token, 'getStickerSet', { name: setName });
    if (!res.data?.ok) {
        const desc = res.data?.description || 'tidak diketahui';
        if (/invalid/i.test(desc)) {
            throw new Error(`Set stiker "${setName}" tidak ditemukan atau bukan set publik.`);
        }
        throw new Error(`Telegram API menolak permintaan: ${desc}`);
    }

    const set = res.data.result;
    const list = set.stickers || [];
    if (list.length === 0) throw new Error('Set stiker kosong.');

    const total = list.length;
    const packName = set.title || setName;
    const stickers = [];
    let animatedCount = 0;
    let skipped = 0;
    let failed = 0;
    let lottieStatic = 0;

    // Serial + jeda 250 ms. Paralel (4 atau 2) memicu 429 / request menggantung dari
    // Telegram Bot API — hasil nyatanya 27/40 gagal. Serial ~0,7 s/stiker lebih lambat
    // tapi hampir selalu 40/40.
    for (let i = 0; i < total; i++) {
        const st = list[i];
        try {
            const r = await withRetry(async () => {
                if (st.is_animated) {
                    // Stiker Lottie (.tgs) tidak bisa dirender ffmpeg. Fallback: pakai
                    // thumbnail statis dari Telegram (masih .webp) supaya tidak kosong.
                    const thumbId = st.thumbnail?.file_id || st.thumb?.file_id;
                    if (!thumbId) return { skipped: true };

                    const thumbRes = await api(token, 'getFile', { file_id: thumbId });
                    if (!thumbRes.data?.ok) return { skipped: true };

                    const thumbBuf = await downloadFile(token, thumbRes.data.result.file_path);
                    if (!thumbBuf || thumbBuf.length === 0) return { skipped: true };

                    return { buffer: await createSticker(thumbBuf), fromThumb: true };
                }

                const fileRes = await api(token, 'getFile', { file_id: st.file_id });
                if (!fileRes.data?.ok) throw new Error(fileRes.data?.description || 'getFile gagal');

                const buf = await downloadFile(token, fileRes.data.result.file_path);
                if (!buf || buf.length === 0) throw new Error('file kosong');

                if (st.is_video) {
                    // Stiker video Telegram = .webm (VP9) → ffmpeg bisa langsung
                    const tmp = path.join(os.tmpdir(), `tg_vid_${String(st.file_id).slice(-8)}_${Date.now()}_${i}.webm`);
                    fs.writeFileSync(tmp, buf);
                    try {
                        const webpPath = await createAnimatedSticker(tmp);
                        const out = fs.readFileSync(webpPath);
                        try { fs.unlinkSync(webpPath); } catch { /* ignore */ }
                        return { buffer: out, animated: true };
                    } finally {
                        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
                    }
                }
                return { buffer: await createSticker(buf) };
            }, `Telegram sticker ${i + 1}/${total}`);

            if (r?.skipped) {
                skipped++;
                log.warn(`Stiker ${i + 1}/${total} adalah Lottie (.tgs), dilewati`);
            } else if (r?.buffer) {
                stickers.push(r.buffer);
                if (r.animated) animatedCount++;
                else if (r.fromThumb) lottieStatic++;
            }
        } catch (err) {
            failed++;
            log.warn(`Telegram sticker ${i + 1}/${total} gagal total: ${err?.message || err}`);
        }

        if (typeof opts.onProgress === 'function') {
            try { opts.onProgress({ index: i + 1, total }); } catch { /* ignore */ }
        }

        // Jeda 250 ms antar stiker + istirahat 5 detik tiap 10 stiker.
        // Bot API membatasi unduhan file (~10-15 file berturut-turut lalu 429/timeout),
        // jadi batch kecil jauh lebih stabil daripada menembak 40 sekaligus.
        await sleep(250);
        if ((i + 1) % 10 === 0 && (i + 1) < total) {
            log.info(`Telegram: istirahat 5s setelah ${i + 1}/${total} stiker (hindari rate limit)`);
            await sleep(5000);
        }
    }

    return { packName, stickers, animatedCount, lottieStatic, skipped, failed, total };
};
