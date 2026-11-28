import { exec } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import os from 'os';
import fs from 'fs';
import axios from 'axios';
import sharp from 'sharp';
import { chromium } from 'playwright-chromium';
import { log } from '../utils/logger.js';

const execAsync = promisify(exec);

// List of generic portal URLs that cannot be snapshot-ted directly
const GENERIC_PORTAL_URLS = [
    'atcs.cianjurkab.go.id',
    'atcs-dishub.bandung.go.id',
    'atcs.jakarta.go.id',
    'atcsdishub.medan.go.id',
];

const isGenericPortal = (url) => {
    return GENERIC_PORTAL_URLS.some(domain => url.includes(domain)) &&
        !url.includes('.m3u8') && !url.includes('.mp4') &&
        !url.includes('stream') && !url.includes('camera') && !url.includes('live');
};

const ATCS_STREAM_REFERERS = [
    { match: 'atcs-dishub.bandung.go.id', referer: 'https://atcs-dishub.bandung.go.id/' },
    { match: 'atcs.cianjurkab.go.id', referer: 'https://atcs.cianjurkab.go.id/' },
];

const getStreamReferer = (url) => {
    for (const { match, referer } of ATCS_STREAM_REFERERS) {
        if (url.includes(match)) return referer;
    }
    return null;
};

const buildRequestHeaders = (url) => {
    const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
    };
    const referer = getStreamReferer(url);
    if (referer) headers.Referer = referer;
    return headers;
};

/**
 * Bangun argumen -headers ffmpeg HANYA jika memang butuh Referer.
 * Kalau header dikirim tanpa perlu, server di balik Cloudflare (mis. hls.belitung.go.id)
 * membalas 403 Forbidden walau stream-nya hidup.
 */
const buildFfmpegHeaderArg = (url) => {
    const referer = getStreamReferer(url);
    if (!referer) return null;
    const parts = [
        'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        `Referer: ${referer}`,
    ];
    return parts.map((h) => `${h}\\r\\n`).join('');
};

export const cctvService = {
    /**
     * Validate if URL is reachable and not a 404 page
     */
    validateUrl: async (url) => {
        try {
            const res = await axios.get(url, {
                timeout: 10000,
                headers: buildRequestHeaders(url),
                validateStatus: () => true
            });
            if (res.status >= 400) return false;
            if (typeof res.data === 'string') {
                const text = res.data.trim();
                if (text.startsWith('#EXTM3U')) return true;
                const html = text.toLowerCase();
                if (html.includes('404 page not found') || html.includes('<title>404') ||
                    html.includes('halaman tidak ditemukan')) {
                    return false;
                }
            }
            return true;
        } catch (e) {
            return false;
        }
    },

    /**
     * Capture a single frame from an m3u8 stream or screenshot a portal page
     * @param {string} url 
     * @returns {Promise<string>} Path to the captured image
     */
    captureFrame: async (url) => {
        // Reject generic portal home pages — they won't show useful camera feed
        if (isGenericPortal(url)) {
            throw new Error(`URL ini adalah halaman portal umum, bukan stream kamera spesifik. Coba tentukan nama lokasi kamera yang lebih spesifik.`);
        }

        const isValid = await cctvService.validateUrl(url);
        if (!isValid) {
            throw new Error('OFFLINE_404');
        }

        const outputPath = path.join(os.tmpdir(), `cctv_${Date.now()}.jpg`);
        const isM3u8 = url.split('?')[0].toLowerCase().endsWith('.m3u8');

        try {
            if (isM3u8) {
                // HLS live streams (e.g. Bandung ATCS) hang with -reconnect flags — use short probe instead
                log.system(`Capturing CCTV frame from HLS stream: ${url}`);
                const headerArg = buildFfmpegHeaderArg(url);
                const headerOpt = headerArg ? `-headers "${headerArg}" ` : '';
                const cmd = `ffmpeg -y ${headerOpt}-analyzeduration 5000000 -probesize 5000000 -rw_timeout 15000000 -i "${url}" -frames:v 1 -update 1 -q:v 2 "${outputPath}"`;
                await execAsync(cmd, { timeout: 30000 });

                if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1000) {
                    throw new Error('Gagal menghasilkan gambar dari stream.');
                }

                log.success(`CCTV frame captured: ${outputPath} (${fs.statSync(outputPath).size} bytes)`);
                return outputPath;
            } else {
                // Use Playwright for portal pages (JavaScript-rendered)
                log.system(`Capturing screenshot via Playwright: ${url}`);
                return await cctvService.captureScreenshot(url, outputPath);
            }
        } catch (error) {
            log.error('CCTV Capture failed, trying Playwright fallback:', error.message);

            // Fallback: try Playwright screenshot
            try {
                return await cctvService.captureScreenshot(url, outputPath);
            } catch (fallbackError) {
                log.error('Fallback screenshot failed:', fallbackError.message);
                if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
                throw new Error('Stream CCTV tidak dapat diakses atau sedang offline.');
            }
        }
    },

    /**
     * Capture screenshot using Playwright (replaces google-chrome --headless)
     * @param {string} url 
     * @param {string} outputPath 
     * @returns {Promise<string>}
     */
    captureScreenshot: async (url, outputPath) => {
        log.system(`Capturing screenshot via Playwright: ${url}`);
        const tempRawPath = outputPath.replace('.jpg', '_raw.png');

        let browser;
        try {
            browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
            const page = await browser.newPage();
            await page.setViewportSize({ width: 1366, height: 768 });
            await page.setExtraHTTPHeaders({
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
            });

            // Navigate to page, wait for it to load
            await page.goto(url, { timeout: 25000, waitUntil: 'networkidle' });
            await page.waitForTimeout(3000); // Extra wait for JS rendering

            await page.screenshot({ path: tempRawPath, fullPage: false });

            if (!fs.existsSync(tempRawPath) || fs.statSync(tempRawPath).size < 1000) {
                throw new Error('Screenshot kosong atau terlalu kecil.');
            }

            // Process with sharp
            await sharp(tempRawPath)
                .jpeg({ quality: 85 })
                .toFile(outputPath);

            if (fs.existsSync(tempRawPath)) fs.unlinkSync(tempRawPath);

            log.success(`Screenshot saved: ${outputPath} (${fs.statSync(outputPath).size} bytes)`);
            return outputPath;

        } finally {
            if (browser) await browser.close();
        }
    },
};

export default cctvService;
