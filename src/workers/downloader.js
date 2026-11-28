import { exec } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs';
import { log } from '../utils/logger.js';
import { settings } from '../config/settings.js';
import { cacheService } from '../services/cacheService.js';
import { usageService } from '../services/usageService.js';

const execAsync = promisify(exec);
const DOWNLOAD_DIR = path.resolve(process.cwd(), 'temp/downloads');
const EXEC_TIMEOUT = 120_000; // 2 minutes max for any yt-dlp command

/**
 * Checks if a URL is from TikTok
 * @param {string} url
 * @returns {boolean}
 */
const isTikTokUrl = (url) => /tiktok\.com|vm\.tiktok|vt\.tiktok/i.test(url);

/**
 * Maps technical errors to user-friendly messages
 * @param {Error|string} error 
 * @returns {string}
 */
const mapError = (error) => {
    const msg = typeof error === 'string' ? error : error.message;
    
    if (msg.includes('You need to log in') || msg.includes('posts are private') || msg.includes('private')) {
        return '❌ Akun ini bersifat *Private*. Bot tidak bisa mengaksesnya kecuali Anda mengunggah cookies dari akun yang memfollow user tersebut.';
    }
    if (msg.includes('HTTP redirect to login page') || msg.includes('accounts/login')) {
        return '❌ Sesi login kedaluwarsa atau cookies tidak valid. Silakan update file cookies.txt Anda agar bot bisa mengakses konten platform ini.';
    }
    if (msg.includes('Video unavailable') || msg.includes('not found') || msg.includes('404')) {
        return '❌ Konten tidak ditemukan atau sudah dihapus.';
    }
    if (msg.includes('Unsupported URL')) {
        return '❌ Link tidak didukung atau formatnya salah.';
    }
    if (msg.includes('Sign in to confirm you are not a bot') || msg.includes('IncompleteYouTubeResponse')) {
        return '❌ Terdeteksi bot oleh platform. Mohon coba lagi beberapa saat lagi atau gunakan cookies baru.';
    }
    if (msg.includes('Sign in to confirm your age')) {
        return '❌ Konten ini dibatasi usia (Age Restricted).';
    }
    if (msg.includes('TIMEOUT') || msg.includes('took too long')) {
        return '❌ Server platform terlalu lama merespons (>2 menit). Coba lagi nanti atau gunakan link alternatif.';
    }
    
    return `❌ Terjadi kesalahan teknis: ${msg.split('\n')[0]}`;
};

/**
 * Generates a thumbnail for a video file
 * @param {string} videoPath 
 * @param {string} outputPath 
 */
const generateThumbnail = async (videoPath, outputPath) => {
    try {
        await execAsync(`ffmpeg -i "${videoPath}" -ss 00:00:01 -vframes 1 "${outputPath}" -y`);
        return outputPath;
    } catch (err) {
        log.warn(`Failed to generate thumbnail: ${err.message}`);
        return null;
    }
};

/**
 * Deteksi encoder H.264 yang benar-benar ada di ffmpeg sistem.
 * Fedora pakai `ffmpeg-free` yang TIDAK punya libx264 (cuma libopenh264),
 * sedangkan Arch punya libx264. Tanpa ini, re-encode selalu gagal di Fedora.
 */
let h264EncoderCache;
const detectH264Encoder = async () => {
    if (h264EncoderCache !== undefined) return h264EncoderCache;
    h264EncoderCache = null;
    try {
        const { stdout } = await execAsync('ffmpeg -hide_banner -encoders');
        for (const enc of ['libx264', 'libopenh264']) {
            if (new RegExp(`\\b${enc}\\b`).test(stdout)) {
                h264EncoderCache = enc;
                break;
            }
        }
        log.info(`[Downloader] H.264 encoder terdeteksi: ${h264EncoderCache || 'TIDAK ADA (install ffmpeg lengkap)'}`);
    } catch (err) {
        log.warn(`[Downloader] Gagal deteksi encoder ffmpeg: ${err.message}`);
    }
    return h264EncoderCache;
};

const encoderArgs = (enc) => {
    switch (enc) {
        case 'libx264': return '-c:v libx264 -preset fast -crf 23';
        case 'libopenh264': return '-c:v libopenh264 -b:v 2M -g 60 -pix_fmt yuv420p';
        default: return null;
    }
};

/**
 * Ensures a video file uses H.264+AAC codecs for WhatsApp playback compatibility.
 * Re-encodes via ffmpeg if the video uses VP9, AV1, or other unsupported codecs.
 * @param {string} filePath
 */
const ensureWhatsAppCompatible = async (filePath) => {
    if (!/\.mp4$/i.test(filePath)) return;

    const tempPath = filePath.replace(/\.mp4$/i, '_conv.mp4');
    try {
        const { stdout: vcodecOut } = await execAsync(
            `ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of default=noprint_wrappers=1:nokey=1 "${filePath}"`
        );
        const vcodec = vcodecOut.trim().toLowerCase();

        let acodec = '';
        try {
            const { stdout: acodecOut } = await execAsync(
                `ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of default=noprint_wrappers=1:nokey=1 "${filePath}"`
            );
            acodec = acodecOut.trim().toLowerCase();
        } catch { /* video tanpa audio */ }

        const videoOk = vcodec === 'h264';
        const audioOk = !acodec || acodec === 'aac';

        if (videoOk && audioOk) {
            log.info(`[Downloader] ${path.basename(filePath)} sudah H.264${acodec ? '+AAC' : ''}, skip re-encode`);
            return;
        }

        // Video sudah H.264, cuma audio yang tidak kompatibel (mis. Opus di MP4)
        if (videoOk && !audioOk) {
            log.info(`[Downloader] Audio ${acodec} → AAC (video di-copy)...`);
            await execAsync(
                `ffmpeg -i "${filePath}" -c:v copy -c:a aac -b:a 128k -movflags +faststart "${tempPath}" -y`,
                { timeout: EXEC_TIMEOUT }
            );
        } else {
            const encoder = await detectH264Encoder();
            const args = encoderArgs(encoder);
            if (!args) {
                log.warn(`[Downloader] ${path.basename(filePath)} codec ${vcodec} tidak didukung WhatsApp dan tidak ada encoder H.264.`);
                log.warn(`[Downloader] Fix: sudo dnf swap ffmpeg-free ffmpeg --allowerasing`);
                return; // biarkan file asli, jangan dihapus
            }
            log.info(`[Downloader] Re-encode ${vcodec}${acodec ? '/' + acodec : ''} → H.264/AAC pakai ${encoder}...`);
            await execAsync(
                `ffmpeg -i "${filePath}" ${args} -c:a aac -b:a 128k -movflags +faststart "${tempPath}" -y`,
                { timeout: EXEC_TIMEOUT }
            );
        }

        fs.unlinkSync(filePath);
        fs.renameSync(tempPath, filePath);
        log.success(`[Downloader] ${path.basename(filePath)} siap diputar di WhatsApp`);
    } catch (err) {
        log.warn(`[Downloader] Re-encode gagal, pakai file asli: ${err.message}`);
        try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch { /* ignore */ }
    }
};

/**
 * Embeds metadata into an MP3 file
 * @param {string} filePath 
 * @param {string} title 
 * @param {string} artist 
 */
const embedAudioMetadata = async (filePath, title, artist = 'Aruthtale AI') => {
    try {
        const tempPath = filePath.replace('.mp3', '_tagged.mp3');
        await execAsync(`ffmpeg -i "${filePath}" -metadata title="${title}" -metadata artist="${artist}" -c copy "${tempPath}" -y`);
        fs.renameSync(tempPath, filePath);
    } catch (err) {
        log.warn(`Failed to embed metadata: ${err.message}`);
    }
};

/**
 * Cari binary gallery-dl. systemd --user tidak mewarisi PATH shell, dan gallery-dl
 * di mesin ini dipasang di venv user (~/.local/venvs/gallery-dl), jadi tidak selalu
 * ketemu lewat nama saja.
 * @returns {string|null} path absolut, atau null kalau tidak ada
 */
const resolveGalleryDl = () => {
    const home = process.env.HOME || '';
    const candidates = [
        process.env.GALLERY_DL_PATH,
        home ? path.join(home, '.local/bin/gallery-dl') : null,
        home ? path.join(home, '.local/venvs/gallery-dl/bin/gallery-dl') : null,
        '/usr/local/bin/gallery-dl',
        '/usr/bin/gallery-dl'
    ].filter(Boolean);
    for (const c of candidates) {
        try { if (fs.existsSync(c)) return c; } catch { /* ignore */ }
    }
    return null;
};

/**
 * Resolve file cookies ke path absolut, hanya kalau benar-benar ada.
 * @returns {string|null}
 */
const resolveCookiesFile = () => {
    const p = settings.cookiesPath;
    if (!p) return null;
    const abs = path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
    try { return fs.existsSync(abs) ? abs : null; } catch { return null; }
};

/**
 * Cek apakah file cookies berisi cookie untuk domain tertentu.
 * @param {string|null} file
 * @param {string} domain contoh: 'instagram.com'
 */
const cookiesHasDomain = (file, domain) => {
    if (!file) return false;
    try {
        const raw = fs.readFileSync(file, 'utf8');
        return raw.toLowerCase().includes(domain) || raw.includes('sessionid');
    } catch { return false; }
};

/**
 * Cari semua file gambar di direktori (rekursif).
 * @param {string} dir
 * @returns {string[]}
 */
const findImages = (dir) => {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir)) {
        const full = path.join(dir, entry);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) out.push(...findImages(full));
        else if (/\.(jpg|jpeg|png|webp|gif)$/i.test(full) && stat.size > 1024) out.push(full);
    }
    return out.sort();
};

/**
 * Pesan error khusus untuk !img (gallery-dl / yt-dlp).
 */
const mapImageError = (rawLog, url) => {
    const msg = String(rawLog || '');
    const isIg = /instagram\.com/i.test(url);

    if (!resolveGalleryDl() && !msg.trim()) {
        return '❌ *gallery-dl belum terpasang.* Jalankan: `pip install --user gallery-dl` (atau lewat venv) lalu restart bot.';
    }
    if (isIg && /login|redirect to login|sessionid|401|403/i.test(msg)) {
        return '❌ *Instagram wajib login.* Export cookies `instagram.com` (cookie `sessionid` + `csrftoken`) ke `cookies.txt`, lalu restart bot. Tanpa itu Instagram menolak semua link publik.';
    }
    if (/login|redirect to login/i.test(msg)) {
        return '❌ Platform ini minta login. Update `cookies.txt` dengan cookies akun kamu, lalu restart bot.';
    }
    if (/404|not found|does not exist/i.test(msg)) {
        return '❌ Postingan tidak ditemukan atau sudah dihapus.';
    }
    if (/Unsupported URL|No suitable extractor/i.test(msg)) {
        return '❌ Link tidak didukung untuk ekstraksi gambar.';
    }
    return `❌ Gagal mengambil gambar: ${msg.split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 200) || 'tidak ada gambar ditemukan'}`;
};

export const downloaderService = {
    /**
     * Download media from various platforms using yt-dlp
     * @param {string} url - The media URL
     * @returns {Promise<{files: Array<{filePath: string, title: string, duration: string}>}>}
     */
    download: async (url, userId) => {
        const timestamp = Date.now();
        const outputSubDir = path.join(DOWNLOAD_DIR, `batch_${timestamp}`);
        
        if (!fs.existsSync(outputSubDir)) fs.mkdirSync(outputSubDir, { recursive: true });

        log.info(`Starting batch download for: ${url}`);
        
        try {
            // 1. Route specific platforms to preferred tools
            const isIGStoryOrHighlight = url.includes('instagram.com/stories/') || url.includes('instagram.com/highlights/');
            
            if (isIGStoryOrHighlight) {
                log.info(`[Downloader] Instagram Story/Highlight detected, using gallery-dl strategy...`);
                // Force a throw to trigger the gallery-dl fallback immediately
                throw new Error('Unsupported URL: Instagram Story/Highlight requires specialized scraper');
            }

            // 2. Normal yt-dlp flow
            let entries = await cacheService.get(url);
            let stdoutRaw;
            
            const userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
            const browser = settings.browserCookies;
            // TikTok doesn't need cookies and browser cookies can cause hangs (locked Chrome profile)
            const isTikTok = isTikTokUrl(url);
            const cookiesArg = isTikTok
                ? ''
                : (settings.cookiesPath ? `--cookies "${settings.cookiesPath}"` : `--cookies-from-browser ${browser}`);

            if (!entries) {
                log.info(`Cache miss for ${url}, fetching fresh metadata...${isTikTok ? ' (TikTok: skipping cookies)' : ''}`);
                try {
                    const { stdout } = await execAsync(
                        `yt-dlp --dump-json ${cookiesArg} --socket-timeout 30 --user-agent "${userAgent}" "${url}"`,
                        { timeout: EXEC_TIMEOUT }
                    );
                    stdoutRaw = stdout;
                } catch (err) {
                    if (err.killed) throw new Error('TIMEOUT: yt-dlp took too long (>2 min). The platform might be blocking the request.');
                    // Fallback for Instagram Stories if chrome fails and no static cookies file is provided
                    if (err.message.includes('log in') && browser === 'chrome' && !settings.cookiesPath) {
                        log.info('Chrome cookies failed for IG Story, trying Firefox fallback...');
                        const { stdout } = await execAsync(
                            `yt-dlp --dump-json --cookies-from-browser firefox --socket-timeout 30 --user-agent "${userAgent}" "${url}"`,
                            { timeout: EXEC_TIMEOUT }
                        );
                        stdoutRaw = stdout;
                    } else {
                        throw err;
                    }
                }
                
                const metadataLines = stdoutRaw.trim().split('\n');
                entries = metadataLines.map(line => JSON.parse(line));
                await cacheService.set(url, entries);
            } else {
                log.info(`Cache hit for ${url}`);
            }

            // 🛡️ Disk-Bomb Guard (200MB Max)
            const totalSize = entries.reduce((acc, entry) => acc + (entry.filesize || entry.filesize_approx || 0), 0);
            const MAX_SIZE = 200 * 1024 * 1024; // 200MB
            
            if (totalSize > MAX_SIZE) {
                const sizeInMB = (totalSize / (1024 * 1024)).toFixed(1);
                log.warn(`Download blocked: File too large (${sizeInMB}MB)`);
                throw new Error(`FILE_TOO_LARGE:${sizeInMB}`);
            }

            // Build yt-dlp command to download all into the subdir
            const finalCookiesArg = isTikTok
                ? ''
                : ((stdoutRaw && stdoutRaw.includes('firefox') && !settings.cookiesPath)
                    ? '--cookies-from-browser firefox'
                    : (settings.cookiesPath ? `--cookies "${settings.cookiesPath}"` : `--cookies-from-browser ${settings.browserCookies}`));
                
            const command = `yt-dlp ` +
                            `-f "bv*[height<=720]+ba/b[height<=720]/bv*+ba/b" ` +
                            `--merge-output-format mp4 ` +
                            `${finalCookiesArg} ` +
                            `--socket-timeout 30 ` +
                            `--user-agent "${userAgent}" ` +
                            `--no-warnings ` +
                            `-o "${outputSubDir}/%(autonumber)03d_%(title)s.%(ext)s" ` +
                            `"${url}"`;
            
            log.info(`Executing batch: ${command}`);
            await execAsync(command, { timeout: EXEC_TIMEOUT });

            // Find all downloaded media files & generate thumbnails
            const files = [];
            const readdir = fs.readdirSync(outputSubDir)
                .filter(f => /\.(mp4|gif|webm|mkv)$/i.test(f))
                .sort((a, b) => {
                    const idxA = parseInt(a.split('_')[0]) || 0;
                    const idxB = parseInt(b.split('_')[0]) || 0;
                    return idxA - idxB;
                });
            
            for (let i = 0; i < readdir.length; i++) {
                const fileName = readdir[i];
                const entry = entries[i] || entries[0];
                const filePath = path.join(outputSubDir, fileName);

                // Re-encode VP9/AV1 → H.264 for WhatsApp playback
                await ensureWhatsAppCompatible(filePath);

                const thumbPath = filePath.replace(/\.[^.]+$/, '.jpg');
                await generateThumbnail(filePath, thumbPath);

                files.push({
                    filePath,
                    thumbnailPath: thumbPath,
                    size: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
                    title: entry.title || fileName,
                    duration: entry.duration_string || 'N/A'
                });
            }

            // Ukuran asli dari file di disk (metadata filesize sering 0/kosong)
            const realBytes = files.reduce((acc, f) => acc + (f.size || 0), 0);
            const totalSizeMb = ((realBytes || totalSize) / (1024 * 1024)).toFixed(2);
            log.success(`Batch download complete: ${totalSizeMb}MB`);
            
            // 📊 Log Usage
            if (userId) {
                await usageService.logUsage(userId, 'DOWNLOAD_MB', totalSizeMb);
            }
            
            return { 
                files,
                tempDir: outputSubDir,
                totalSizeMb
            };
        } catch (error) {
            // 🔄 Fallback to gallery-dl for unsupported URLs (like IG Highlights, photo posts)
            if (error.message.includes('Unsupported URL') || error.message.includes('Falling back on generic') || error.message.includes('No video formats found')) {
                log.info('yt-dlp failed with Unsupported URL, trying gallery-dl fallback...');
                try {
                    const cookiesArg = settings.cookiesPath ? `--cookies "${settings.cookiesPath}"` : `--cookies-from-browser ${settings.browserCookies}`;
                    const galleryCommand = `gallery-dl ${cookiesArg} -D "${outputSubDir}" "${url}"`;
                    await execAsync(galleryCommand, { timeout: EXEC_TIMEOUT });

                    // Find all downloaded files (mp4, jpg, etc)
                    const findFiles = (dir) => {
                        let results = [];
                        const list = fs.readdirSync(dir);
                        list.forEach(file => {
                            file = path.join(dir, file);
                            const stat = fs.statSync(file);
                            if (stat && stat.isDirectory()) {
                                results = results.concat(findFiles(file));
                            } else {
                                results.push(file);
                            }
                        });
                        return results;
                    };

                    const allFiles = findFiles(outputSubDir);
                    const files = [];
                    for (const f of allFiles) {
                        const thumbPath = f.endsWith('.mp4') ? f.replace('.mp4', '.jpg') : null;
                        if (thumbPath) await generateThumbnail(f, thumbPath);

                        files.push({
                            filePath: f,
                            thumbnailPath: thumbPath,
                            title: path.basename(f),
                            duration: 'N/A'
                        });
                    }

                    if (files.length > 0) {
                        return { files, tempDir: outputSubDir };
                    }
                } catch (galErr) {
                    log.error('Gallery-dl fallback also failed:', galErr.message);
                    throw new Error(mapError(galErr));
                }
            }

            log.error('Batch download error:', error.message);
            throw new Error(mapError(error));
        }
    },

    /**
     * Cleanup downloaded file
     * @param {string} filePath 
     */
    cleanup: (targetPath) => {
        if (!targetPath || !targetPath.includes('temp/downloads')) return;
        try {
            if (fs.existsSync(targetPath)) {
                if (fs.lstatSync(targetPath).isDirectory()) {
                    fs.rmSync(targetPath, { recursive: true, force: true });
                } else {
                    fs.unlinkSync(targetPath);
                }
                log.info(`Cleaned up: ${path.basename(targetPath)}`);
            }
        } catch (error) {
            log.error('Cleanup error:', error.message);
        }
    },

    /**
     * Download individual images from a gallery/slideshow
     * @param {string} url 
     * @returns {Promise<string[]>} Array of image file paths
     */
    downloadImages: async (url, userId) => {
        const timestamp = Date.now();
        const outputSubDir = path.join(DOWNLOAD_DIR, `img_${timestamp}`);

        if (!fs.existsSync(outputSubDir)) fs.mkdirSync(outputSubDir, { recursive: true });

        log.info(`Extracting images from: ${url}`);

        const userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
        const cookieFile = resolveCookiesFile();
        const cookieArg = cookieFile ? `--cookies "${cookieFile}"` : '';
        const gdl = resolveGalleryDl();

        if (!cookieFile && settings.cookiesPath) {
            log.warn(`File cookies tidak ditemukan: ${settings.cookiesPath} — lanjut tanpa cookies`);
        }
        if (/instagram\.com/i.test(url) && cookieFile && !cookiesHasDomain(cookieFile, 'instagram.com')) {
            log.warn('cookies.txt tidak berisi cookie instagram.com — Instagram kemungkinan menolak (perlu sessionid)');
        }

        // Daftar percobaan berurutan. gallery-dl paling bagus untuk galeri/slideshow,
        // yt-dlp jadi cadangan (mis. carousel Instagram / foto TikTok).
        const attempts = [];
        if (gdl) {
            attempts.push({
                name: 'gallery-dl',
                cmd: `"${gdl}" ${cookieArg} --user-agent "${userAgent}" -D "${outputSubDir}" "${url}"`.replace(/\s+/g, ' ')
            });
        }
        attempts.push({
            name: 'yt-dlp',
            // --playlist-end (bukan --no-playlist): carousel IG itu "playlist" gambar,
            // jadi butuh playlist supaya semua foto ikut, tapi dibatasi 30.
            cmd: `yt-dlp ${cookieArg} --no-warnings --playlist-end 30 --user-agent "${userAgent}" -o "${outputSubDir}/%(autonumber)03d_%(id)s.%(ext)s" "${url}"`.replace(/\s+/g, ' ')
        });

        let lastLog = '';
        try {
            for (const attempt of attempts) {
                try {
                    log.info(`!img via ${attempt.name}...`);
                    await execAsync(attempt.cmd, { timeout: EXEC_TIMEOUT, maxBuffer: 20 * 1024 * 1024 });
                } catch (err) {
                    lastLog += `[${attempt.name}] ${err.stderr || err.message || ''}\n`;
                    log.warn(`!img ${attempt.name} gagal: ${(err.stderr || err.message || '').split('\n')[0]}`);
                }

                const images = findImages(outputSubDir);
                if (images.length > 0) {
                    log.info(`!img ${attempt.name}: ${images.length} gambar`);
                    return { images, tempDir: outputSubDir };
                }
                lastLog += `[${attempt.name}] tidak ada file gambar\n`;
            }

            // Tidak ada gambar sama sekali → bersihkan folder kosong
            try { fs.rmSync(outputSubDir, { recursive: true, force: true }); } catch { /* ignore */ }
            throw new Error(mapImageError(lastLog, url));
        } catch (error) {
            log.error('Image download error:', error.message);
            try { fs.rmSync(outputSubDir, { recursive: true, force: true }); } catch { /* ignore */ }
            throw error;
        }
    },

    /**
     * Download audio only (MP3) from various platforms
     * @param {string} url 
     * @returns {Promise<{files: Array<{filePath: string, title: string, duration: string}>}>}
     */
    downloadAudio: async (url, userId) => {
        const timestamp = Date.now();
        const outputSubDir = path.join(DOWNLOAD_DIR, `audio_${timestamp}`);
        
        if (!fs.existsSync(outputSubDir)) fs.mkdirSync(outputSubDir, { recursive: true });

        log.info(`Starting audio extraction for: ${url}`);
        
        try {
            // Check Cache First
            let entries = await cacheService.get(url);
            
            const userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
            const cookiesArg = settings.cookiesPath ? `--cookies "${settings.cookiesPath}"` : `--cookies-from-browser ${settings.browserCookies}`;
            
            if (!entries) {
                log.info(`Cache miss for audio ${url}, fetching fresh metadata...`);
                const { stdout: stdoutRaw } = await execAsync(
                    `yt-dlp --dump-json ${cookiesArg} --socket-timeout 30 --user-agent "${userAgent}" "${url}"`,
                    { timeout: EXEC_TIMEOUT }
                );
                const metadataLines = stdoutRaw.trim().split('\n');
                entries = metadataLines.map(line => JSON.parse(line));
                await cacheService.set(url, entries);
            } else {
                log.info(`Cache hit for audio ${url}`);
            }

            // 🛡️ Duration Guard (Max 15 minutes)
            const MAX_DURATION = 900; // 15 minutes in seconds
            for (const entry of entries) {
                if (entry.duration && entry.duration > MAX_DURATION) {
                    const durationMins = Math.round(entry.duration / 60);
                    throw new Error(`Durasi terlalu panjang (${durationMins} menit). Maksimal yang diizinkan adalah 15 menit agar bot tidak error.`);
                }
            }

            // 2. Download & Extract Audio
            const command = `yt-dlp ` +
                            `-x --audio-format mp3 ` +
                            `--audio-quality 0 ` +
                            `${cookiesArg} ` +
                            `--user-agent "${userAgent}" ` +
                            `--no-warnings ` +
                            `-o "${outputSubDir}/%(autonumber)03d_%(title)s.%(ext)s" ` +
                            `"${url}"`;
            
            log.info(`Executing audio extraction: ${command}`);
            await execAsync(command, { timeout: EXEC_TIMEOUT });

            // 3. Find files & Tag metadata
            const files = [];
            const readdir = fs.readdirSync(outputSubDir).filter(f => f.endsWith('.mp3'));
            
            for (let i = 0; i < readdir.length; i++) {
                const fileName = readdir[i];
                const entry = entries[i] || entries[0];
                const filePath = path.join(outputSubDir, fileName);
                
                await embedAudioMetadata(filePath, entry.title, entry.uploader || 'Aruthtale AI');

                files.push({
                    filePath,
                    title: entry.title || fileName,
                    duration: entry.duration_string || 'N/A'
                });
            }

            return { 
                files,
                tempDir: outputSubDir
            };
        } catch (error) {
            log.error('Audio download error:', error.message);
            throw new Error(mapError(error));
        }
    },

    /**
     * Extracts transcript from YouTube videos using yt-dlp
     * @param {string} url 
     * @returns {Promise<string>} Plain text transcript
     */
    getYouTubeTranscript: async (url) => {
        const timestamp = Date.now();
        const tempFile = path.join(DOWNLOAD_DIR, `subs_${timestamp}`);
        
        try {
            log.info(`Extracting transcript for: ${url}`);
            const userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
            const cookiesArg = settings.cookiesPath ? `--cookies "${settings.cookiesPath}"` : `--cookies-from-browser ${settings.browserCookies}`;
            
            // Attempt to get English or Indonesian subtitles (auto-generated)
            // --write-auto-subs: write automatic captions
            // --skip-download: don't download the video
            // --sub-lang: try indonesian then english
            const command = `yt-dlp --write-auto-subs --skip-download --sub-format srt --sub-lang "id,en" ${cookiesArg} --user-agent "${userAgent}" "${url}" -o "${tempFile}.%(ext)s"`;
            
            await execAsync(command);

            // Find the downloaded subtitle file (could be .id.srt or .en.srt)
            const files = fs.readdirSync(DOWNLOAD_DIR).filter(f => f.startsWith(`subs_${timestamp}`) && f.endsWith('.srt'));
            
            if (files.length === 0) {
                throw new Error('Subtitle tidak ditemukan.');
            }

            const subPath = path.join(DOWNLOAD_DIR, files[0]);
            const content = fs.readFileSync(subPath, 'utf-8');
            
            // Clean up SRT format (remove timestamps and numbers)
            const cleanTranscript = content
                .replace(/\d+\r?\n\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}/g, '') // Remove SRT timing lines
                .replace(/<[^>]*>/g, '') // Remove HTML-like tags
                .split(/\r?\n/)
                .map(line => line.trim())
                .filter(line => line && !/^\d+$/.test(line)) // Remove empty lines and line numbers
                .join(' ');

            // Cleanup
            files.forEach(f => fs.unlinkSync(path.join(DOWNLOAD_DIR, f)));

            return cleanTranscript;
        } catch (error) {
            log.warn('Failed to get YouTube transcript:', error.message);
            throw error;
        }
    },
}