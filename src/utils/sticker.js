import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { log } from './logger.js';
import os from 'os';

const execAsync = promisify(exec);

/** Batas ukuran sticker WhatsApp = 1 MB (pakai 1000 KB biar aman) */
const MAX_STICKER_BYTES = 1000 * 1024;

/**
 * Convert image buffer to sticker-compatible WebP (Static)
 * Otomatis turunkan quality kalau hasilnya > 1MB (batas WhatsApp).
 * @param {Buffer} buffer
 * @returns {Promise<Buffer>}
 */
export const createSticker = async (buffer) => {
    try {
        const base = () => sharp(buffer).resize(512, 512, {
            fit: 'contain',
            background: { r: 0, g: 0, b: 0, alpha: 0 }
        });

        let quality = 80;
        let out = await base().webp({ lossless: false, quality, alphaQuality: 80, effort: 4 }).toBuffer();

        while (out.length > MAX_STICKER_BYTES && quality > 30) {
            quality -= 15;
            out = await base().webp({ lossless: false, quality, alphaQuality: 60, effort: 6 }).toBuffer();
        }

        if (out.length > MAX_STICKER_BYTES) {
            // upaya terakhir: perkecil dimensi
            out = await sharp(buffer)
                .resize(320, 320, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
                .webp({ lossless: false, quality: 40, alphaQuality: 50, effort: 6 })
                .toBuffer();
        }

        if (out.length > MAX_STICKER_BYTES) {
            throw new Error(`Hasil sticker masih ${(out.length / 1024 / 1024).toFixed(2)}MB (batas WhatsApp 1MB)`);
        }

        return out;
    } catch (error) {
        log.error('Static sticker conversion failed:', error.message);
        throw error;
    }
};

/**
 * Convert video/gif file to animated sticker (WebP)
 * @param {string} inputPath
 * @param {{apng?: boolean}} [opts] - apng: input adalah APNG (LINE animated sticker).
 *   APNG butuh `-f apng` dan TIDAK boleh pakai filter fps (bikin ffmpeg hang).
 * @returns {Promise<string>} Path to the resulting webp file
 */
export const createAnimatedSticker = async (inputPath, opts = {}) => {
    const { apng = false } = opts;
    const outputPath = path.join(os.tmpdir(), `sticker_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.webp`);

    const inputArgs = apng ? `-f apng -i "${inputPath}"` : `-i "${inputPath}"`;
    const vf = apng
        ? 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=0x00000000'
        : 'fps=fps=12,scale=512:512:force_original_aspect_ratio=increase,crop=512:512';

    try {
        log.system(`Converting ${apng ? 'APNG' : 'video'} to animated sticker: ${inputPath}`);

        // WhatsApp Animated Sticker Requirements:
        // 1. WebP format
        // 2. 512x512 pixels
        // 3. Max duration: 6 seconds (standard is 3-5s)
        // 4. File size < 1MB
        // 5. Framerate < 30fps

        const cmd = `ffmpeg ${inputArgs} ` +
                    `-vcodec libwebp -filter:v "${vf}" ` +
                    `-lossless 0 -compression_level 6 -q:v 40 -loop 0 -preset default -an -fps_mode passthrough -t 00:00:04 ` +
                    `"${outputPath}" -y`;

        await execAsync(cmd, { timeout: 60000 });

        const size = fs.statSync(outputPath).size;
        if (size > MAX_STICKER_BYTES) {
            log.warn(`Animated sticker ${(size / 1024 / 1024).toFixed(2)}MB > 1MB, kompres ulang...`);
            const cmd2 = `ffmpeg ${inputArgs} ` +
                         `-vcodec libwebp -filter:v "${vf}" ` +
                         `-lossless 0 -compression_level 6 -q:v 20 -loop 0 -preset default -an -fps_mode passthrough -t 00:00:03 ` +
                         `"${outputPath}" -y`;
            await execAsync(cmd2, { timeout: 60000 });
        }

        return outputPath;
    } catch (error) {
        const ffmpegError = error.stderr || error.message;
        log.error('Animated sticker conversion failed:', ffmpegError);
        try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch { /* ignore */ }
        throw new Error('Gagal mengonversi video ke sticker. Pastikan format video didukung.');
    }
};

/**
 * Ambil audio dari video untuk sound sticker: Ogg Opus mono, maks 30 detik.
 * @param {string} inputPath
 * @returns {Promise<string|null>} Path .ogg, atau null kalau sumber tidak punya audio.
 */
export const createStickerSound = async (inputPath) => {
    const outputPath = path.join(os.tmpdir(), `sticker_sound_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.ogg`);
    try {
        await execAsync(
            `ffmpeg -y -i "${inputPath}" -vn -map 0:a:0 ` +
            `-c:a libopus -b:a 48k -ac 1 -ar 48000 -t 30 "${outputPath}"`,
            { timeout: 60000 }
        );

        if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) return null;
        if (fs.statSync(outputPath).size > 1000 * 1000) {
            throw new Error('Audio stiker melebihi 1 MB.');
        }
        return outputPath;
    } catch (error) {
        try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch { /* ignore */ }
        if (error.message === 'Audio stiker melebihi 1 MB.') throw error;
        return null;
    }
};

/**
 * Ambil satu frame dari video (dipakai untuk mode --static pada link video).
 * @param {string} inputPath
 * @returns {Promise<string>} path PNG hasil frame
 */
export const extractVideoFrame = async (inputPath) => {
    const out = path.join(os.tmpdir(), `sticker_frame_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.png`);
    try {
        await execAsync(`ffmpeg -y -ss 0 -i "${inputPath}" -frames:v 1 "${out}"`, { timeout: 30000 });
        if (!fs.existsSync(out) || fs.statSync(out).size === 0) throw new Error('frame kosong');
        return out;
    } catch (error) {
        log.error('Extract video frame failed:', error.stderr || error.message);
        try { if (fs.existsSync(out)) fs.unlinkSync(out); } catch { /* ignore */ }
        throw new Error('Gagal mengambil frame dari video.');
    }
};

export default createSticker;
