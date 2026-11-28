import { chromium } from 'playwright-chromium';
import * as cheerio from 'cheerio';
import axios from 'axios';
import { askNineRouter } from './openrouter.js';
import { cctvService } from '../services/cctvService.js';
import { log } from '../utils/logger.js';

const BANDUNG_ATCS = 'https://atcs-dishub.bandung.go.id';
const BANDUNG_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
    'Referer': `${BANDUNG_ATCS}/`,
    'X-Requested-With': 'XMLHttpRequest',
    'Content-Type': 'application/x-www-form-urlencoded'
};

const cache = new Map();
const CACHE_TTL = 1000 * 60 * 60 * 6; // 6 jam

/**
 * Ask AI via 9Router (single provider)
 */
const askAI = async (prompt, maxTokens = 800) => {
    try {
        const res = await askNineRouter(prompt, 'openrouter/openrouter/owl-alpha', {
            systemInstruction: 'Kamu adalah asisten cerdas untuk data CCTV Indonesia. Jawab singkat dan tepat.',
        });
        return res?.text || null;
    } catch (_) {}
    return null;
};

/**
 * Search the web using Playwright (Google primary, Bing fallback)
 */
const webSearch = async (query) => {
    let browser;
    try {
        browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
        const page = await browser.newPage();
        await page.setExtraHTTPHeaders({
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
            'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
        });
        
        // 1. Try Google Search
        try {
            await page.goto(`https://www.google.com/search?q=${encodeURIComponent(query)}&num=8&hl=id`, {
                timeout: 10000, waitUntil: 'domcontentloaded'
            });
            await page.waitForTimeout(1500);
            const html = await page.content();
            
            if (!html.includes('captcha') && !html.includes('not a robot')) {
                const $ = cheerio.load(html);
                const results = [];
                $('div.g, div[data-sokoban-container]').each((_, el) => {
                    const title = $(el).find('h3').first().text().trim();
                    const link  = $(el).find('a').first().attr('href');
                    const snippet = $(el).find('div[data-sncf], span.aCOpRe, div.VwiC3b').first().text().trim();
                    if (title && link?.startsWith('http')) {
                        results.push({ title, url: link, snippet });
                    }
                });
                if (results.length > 0) {
                    return results.slice(0, 6);
                }
            }
            log.system('[CCTV Agent] Google blocked or returned no results. Falling back to Bing...');
        } catch (googleError) {
            log.warn(`[CCTV Agent] Google search attempt failed: ${googleError.message}. Falling back to Bing...`);
        }

        // 2. Fallback to Bing Search
        await page.goto(`https://www.bing.com/search?q=${encodeURIComponent(query)}&cc=ID`, {
            timeout: 15000, waitUntil: 'domcontentloaded'
        });
        await page.waitForTimeout(2000);
        const html = await page.content();
        const $ = cheerio.load(html);
        const results = [];
        $('li.b_algo').each((_, el) => {
            const titleEl = $(el).find('h2 a');
            const title = titleEl.text().trim();
            let link = titleEl.attr('href');
            const snippet = $(el).find('.b_caption p, .b_algoSlug, .b_lineLimit2, .b_caption').text().trim();
            
            if (title && link) {
                // Decode Bing tracking redirect URL if needed
                if (link.includes('bing.com/ck/a?!')) {
                    try {
                        const urlObj = new URL(link);
                        let uParam = urlObj.searchParams.get('u');
                        if (uParam) {
                            if (uParam.startsWith('a1')) {
                                uParam = uParam.slice(2);
                            }
                            uParam = uParam.replace(/-/g, '+').replace(/_/g, '/');
                            while (uParam.length % 4) {
                                uParam += '=';
                            }
                            const decoded = Buffer.from(uParam, 'base64').toString('utf8');
                            if (decoded.startsWith('http')) {
                                link = decoded;
                            }
                        }
                    } catch (_) {}
                }
                if (link.startsWith('http')) {
                    results.push({ title, url: link, snippet });
                }
            }
        });
        return results.slice(0, 6);
    } catch (e) {
        log.warn(`[CCTV Agent] Web search failed: ${e.message}`);
        return [];
    } finally {
        if (browser) await browser.close();
    }
};

/**
 * Shared Cianjur camera list scraper (runs once, caches for 6h)
 * Returns: [{ id: number, name: string }]
 */
const CIANJUR_CAMERA_CACHE_KEY = '_cianjur_camera_list_';
const getCianjurCameraList = async () => {
    if (cache.has(CIANJUR_CAMERA_CACHE_KEY) && Date.now() - cache.get(CIANJUR_CAMERA_CACHE_KEY).time < CACHE_TTL) {
        return cache.get(CIANJUR_CAMERA_CACHE_KEY).data;
    }

    log.system('[CCTV Agent] Scraping Cianjur ATCS portal camera list...');
    let browser;
    try {
        browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
        const page = await browser.newPage();
        await page.goto('https://atcs.cianjurkab.go.id/', { timeout: 30000, waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(2000); // Let JS render camera buttons

        const list = await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('button'));
            const result = [];
            buttons.forEach(btn => {
                const text = btn.innerText ? btn.innerText.trim() : '';
                const onclick = btn.querySelector('img[onclick]')?.getAttribute('onclick') || btn.getAttribute('onclick') || '';
                const match = onclick.match(/getPlayer\((\d+)\)/);
                if (match && text.length > 0) {
                    result.push({ id: parseInt(match[1]), name: text });
                }
            });
            return result;
        });

        if (list && list.length > 0) {
            log.success(`[CCTV Agent] Cianjur camera list loaded: ${list.length} cameras`);
            cache.set(CIANJUR_CAMERA_CACHE_KEY, { data: list, time: Date.now() });
            return list;
        }
    } catch (err) {
        log.warn(`[CCTV Agent] Cianjur camera list scrape failed: ${err.message}`);
    } finally {
        if (browser) await browser.close();
    }
    return null;
};

/**
 * Bandung ATCS — lokasi & stream via API resmi Dishub Bandung
 * Returns: [{ id_lokasi: string, nama_lokasi: string }]
 */
const BANDUNG_LOCATION_CACHE_KEY = '_bandung_location_list_';
const getBandungLocationList = async () => {
    if (cache.has(BANDUNG_LOCATION_CACHE_KEY) && Date.now() - cache.get(BANDUNG_LOCATION_CACHE_KEY).time < CACHE_TTL) {
        return cache.get(BANDUNG_LOCATION_CACHE_KEY).data;
    }

    log.system('[CCTV Agent] Fetching Bandung ATCS location list...');
    try {
        const res = await axios.post(`${BANDUNG_ATCS}/ajax/lokasi`, null, {
            timeout: 15000,
            headers: BANDUNG_HEADERS
        });
        const list = Array.isArray(res.data) ? res.data : [];
        if (list.length > 0) {
            log.success(`[CCTV Agent] Bandung location list loaded: ${list.length} intersections`);
            cache.set(BANDUNG_LOCATION_CACHE_KEY, { data: list, time: Date.now() });
            return list;
        }
    } catch (err) {
        log.warn(`[CCTV Agent] Bandung location list fetch failed: ${err.message}`);
    }
    return null;
};

const parseBandungCameraList = (html) => {
    const $ = cheerio.load(html);
    const cameras = [];
    $('a[onclick*="showStreamingModal"]').each((_, el) => {
        const onclick = $(el).attr('onclick') || '';
        const idMatch = onclick.match(/showStreamingModal\((\d+)\)/);
        if (!idMatch) return;
        const paragraphs = $(el).find('p').map((__, p) => $(p).text().trim()).get();
        const name = paragraphs.find(t => t.length > 2 && !t.includes('video-play')) || `Kamera ${idMatch[1]}`;
        cameras.push({ id: parseInt(idMatch[1], 10), name });
    });
    return cameras;
};

const getBandungCamerasForLocation = async (idLokasi) => {
    const res = await axios.post(
        `${BANDUNG_ATCS}/ajax/cctv-list`,
        new URLSearchParams({ id: String(idLokasi) }).toString(),
        { timeout: 15000, headers: BANDUNG_HEADERS }
    );
    return parseBandungCameraList(typeof res.data === 'string' ? res.data : '');
};

const getBandungStreamUrl = async (cameraId) => {
    const res = await axios.post(
        `${BANDUNG_ATCS}/ajax/cctv-info`,
        new URLSearchParams({ id: String(cameraId) }).toString(),
        { timeout: 15000, headers: BANDUNG_HEADERS }
    );
    if (res.data?.src) return res.data.src;
    return null;
};

const matchByName = async (items, labelKey, query, logPrefix) => {
    const matchPrompt = `Berikut daftar nama yang tersedia:
${items.map((item, i) => `${i}. ${item[labelKey]}`).join('\n')}

User mencari: "${query}"
Pilih 1 nama terbaik yang paling mendekati. Balas HANYA angka indeks (misal: 3). Jika tidak cocok, balas NOT_FOUND.`;

    const matchIdxStr = await askAI(matchPrompt, 50);
    if (matchIdxStr && !matchIdxStr.includes('NOT_FOUND')) {
        const idxMatch = matchIdxStr.match(/\d+/);
        if (idxMatch) {
            const idx = parseInt(idxMatch[0], 10);
            if (idx >= 0 && idx < items.length) return items[idx];
        }
    }

    const normalized = query.toLowerCase().replace(/[^a-z0-9]/g, '');
    const found = items.find((item) => {
        const name = item[labelKey].toLowerCase();
        const clean = name.replace(/[^a-z0-9]/g, '');
        return name.includes(query.toLowerCase()) || query.toLowerCase().includes(name) ||
            clean.includes(normalized) || normalized.includes(clean);
    });
    if (found) log.system(`[CCTV Agent] ${logPrefix} string match: ${found[labelKey]}`);
    return found || null;
};

const resolveBandungCctvUrl = async (lokasi) => {
    const locations = await getBandungLocationList();
    if (!locations?.length) return null;

    const selectedLoc = await matchByName(locations, 'nama_lokasi', lokasi, 'Bandung location');
    if (!selectedLoc) {
        log.warn(`[CCTV Agent] No Bandung location match for: ${lokasi}`);
        return null;
    }

    log.system(`[CCTV Agent] Bandung location: ${selectedLoc.nama_lokasi} (id: ${selectedLoc.id_lokasi})`);
    const cameras = await getBandungCamerasForLocation(selectedLoc.id_lokasi);
    if (!cameras.length) {
        log.warn(`[CCTV Agent] No cameras at Bandung location: ${selectedLoc.nama_lokasi}`);
        return null;
    }

    const preferredCam = await matchByName(cameras, 'name', lokasi, 'Bandung camera');
    const tryOrder = preferredCam
        ? [preferredCam, ...cameras.filter((c) => c.id !== preferredCam.id)]
        : cameras;

    for (const cam of tryOrder) {
        try {
            const streamUrl = await getBandungStreamUrl(cam.id);
            if (!streamUrl) continue;
            const alive = await cctvService.validateUrl(streamUrl);
            if (!alive) {
                log.warn(`[CCTV Agent] Bandung stream offline: ${cam.name} → ${streamUrl}`);
                continue;
            }
            log.success(`[CCTV Agent] Got Bandung stream URL: ${cam.name} → ${streamUrl}`);
            return streamUrl;
        } catch (err) {
            log.warn(`[CCTV Agent] Bandung camera ${cam.name} failed: ${err.message}`);
        }
    }
    return null;
};

/**
 * Kab. Belitung — portal resmi (Kominfo/Diskominfo Belitung).
 * Tidak ada API: daftar kamera tertanam sebagai JSON di <script id="cameraData">.
 * Catatan: beberapa kamera dialihkan ke YouTube Live (yang bisa sudah berakhir).
 */
const BELITUNG_PORTAL = 'https://cctv.belitung.go.id/';
const BELITUNG_CACHE_KEY = '_belitung_cameras_';
const BELITUNG_ALIASES = ['belitung', 'tanjungpandan', 'tanjung pandan', 'sijuk', 'membalong', 'babel', 'bangka belitung', 'kepulauan bangka belitung'];
const isBelitung = (kota) => BELITUNG_ALIASES.includes(String(kota || '').toLowerCase().trim());

let lastBelitungCameras = null;

/**
 * Ambil HTML portal. Cloudflare sering menantang IP datacenter (403 cf-mitigated: challenge),
 * jadi kalau direct fetch gagal → pakai reader yang mengembalikan HTML mentah.
 */
const fetchBelitungHtml = async () => {
    const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
    };

    try {
        const res = await axios.get(BELITUNG_PORTAL, { timeout: 20000, headers, validateStatus: () => true });
        const html = typeof res.data === 'string' ? res.data : '';
        if (res.status === 200 && html.includes('cameraData')) return html;
        log.warn(`[CCTV Agent] Belitung direct fetch HTTP ${res.status} — pakai fallback reader`);
    } catch (err) {
        log.warn(`[CCTV Agent] Belitung direct fetch gagal (${err.message}) — pakai fallback reader`);
    }

    const res = await axios.get(`https://r.jina.ai/${BELITUNG_PORTAL}`, {
        timeout: 45000,
        headers: { 'x-return-format': 'html', Accept: 'text/html' },
        validateStatus: () => true
    });
    const html = typeof res.data === 'string' ? res.data : '';
    if (res.status !== 200 || !html.includes('cameraData')) {
        throw new Error(`fallback reader HTTP ${res.status}`);
    }
    return html;
};

const getBelitungCameraList = async () => {
    const cached = cache.get(BELITUNG_CACHE_KEY);
    if (cached && Date.now() - cached.time < CACHE_TTL) return cached.data;

    log.system('[CCTV Agent] Fetching Belitung CCTV portal...');
    try {
        const html = await fetchBelitungHtml();
        const raw = html.match(/<script id="cameraData" type="application\/json">([\s\S]*?)<\/script>/);
        if (!raw) {
            log.warn('[CCTV Agent] Belitung: blok cameraData tidak ditemukan');
            return lastBelitungCameras;
        }

        const list = JSON.parse(raw[1]);
        if (!Array.isArray(list) || list.length === 0) return lastBelitungCameras;

        const cameras = list
            .filter((c) => c && (c.is_active === 1 || c.is_active === true || c.is_active === '1'))
            .map((c) => ({
                id: c.id,
                name: c.nama,
                location: c.lokasi || c.nama,
                region: c.region || '',
                category: c.category || '',
                url: c.stream_url,
                isM3u8: /\.m3u8/i.test(c.stream_url || '')
            }));

        log.success(`[CCTV Agent] Belitung cameras loaded: ${cameras.length} (${cameras.filter((c) => c.isM3u8).length} HLS, ${cameras.filter((c) => !c.isM3u8).length} YouTube)`);
        lastBelitungCameras = cameras;
        cache.set(BELITUNG_CACHE_KEY, { data: cameras, time: Date.now() });
        return cameras;
    } catch (err) {
        log.warn(`[CCTV Agent] Belitung portal fetch failed: ${err.message}`);
        return lastBelitungCameras;
    }
};

const resolveBelitungCctvUrl = async (lokasi) => {
    const cameras = await getBelitungCameraList();
    if (!cameras?.length) return null;

    const pool = cameras.filter((c) => c.isM3u8);
    if (!pool.length) return null;

    // 1) coba AI, 2) fallback string match (matchByName sudah handle keduanya)
    let picked = await matchByName(pool, 'name', lokasi, 'Belitung camera');
    if (!picked) {
        // cocokkan juga ke nama lokasi/region
        picked = pool.find((c) => {
            const hay = `${c.name} ${c.location} ${c.region}`.toLowerCase();
            return hay.includes(String(lokasi).toLowerCase());
        }) || null;
    }

    if (picked) {
        try {
            const alive = await cctvService.validateUrl(picked.url);
            if (alive) {
                log.success(`[CCTV Agent] Got Belitung stream URL: ${picked.name} → ${picked.url}`);
                return picked.url;
            }
            // Kamera spesifik yang diminta sedang mati — jangan ganti diam-diam ke kamera lain
            log.warn(`[CCTV Agent] Belitung stream offline: ${picked.name}`);
            return null;
        } catch (err) {
            log.warn(`[CCTV Agent] Belitung camera ${picked.name} failed: ${err.message}`);
            return null;
        }
    }

    // Tidak ada nama yang cocok → pakai kamera pertama yang masih hidup
    for (const cam of pool) {
        try {
            const alive = await cctvService.validateUrl(cam.url);
            if (!alive) {
                log.warn(`[CCTV Agent] Belitung stream offline: ${cam.name}`);
                continue;
            }
            log.success(`[CCTV Agent] Got Belitung stream URL (fallback): ${cam.name} → ${cam.url}`);
            return cam.url;
        } catch (err) {
            log.warn(`[CCTV Agent] Belitung camera ${cam.name} failed: ${err.message}`);
        }
    }
    return null;
};

export const cctvAgent = {

    /**
     * Find available CCTV locations for a city using Google Search + AI
     */
    findAvailableLocations: async (kota) => {
        const key = `locs_${kota.toLowerCase()}`;
        if (cache.has(key) && Date.now() - cache.get(key).time < CACHE_TTL) {
            log.system(`[CCTV Agent] Cache hit: ${kota}`);
            return cache.get(key).data;
        }

        // --- DIRECT ATCS PORTAL GATEWAYS (data resmi, bukan tebakan AI) ---
        if (kota.toLowerCase() === 'cianjur') {
            const cameraList = await getCianjurCameraList();
            if (cameraList && cameraList.length > 0) {
                const names = cameraList.map(c => c.name);
                cache.set(key, { data: names, time: Date.now() });
                return names;
            }
        }

        if (kota.toLowerCase() === 'bandung') {
            const locationList = await getBandungLocationList();
            if (locationList?.length > 0) {
                const names = locationList.map(l => l.nama_lokasi);
                cache.set(key, { data: names, time: Date.now() });
                return names;
            }
        }

        if (isBelitung(kota)) {
            const cameras = await getBelitungCameraList();
            if (cameras?.length > 0) {
                const names = cameras.map((c) => `${c.name}${c.region ? ` — ${c.region}` : ''}`);
                cache.set(key, { data: names, time: Date.now() });
                return names;
            }
        }

        log.system(`[CCTV Agent] Web searching locations for: ${kota}`);
        const results = await webSearch(`CCTV ATCS Dishub ${kota} lokasi kamera live streaming site:.go.id OR ATCS ${kota} daftar persimpangan kamera`);

        if (!results.length) {
            // No results, fall back to AI knowledge
            log.system(`[CCTV Agent] No search results, using AI knowledge for: ${kota}`);
            const aiResult = await askAI(
                `Sebutkan 10-15 nama jalan atau persimpangan di kota ${kota}, Indonesia yang kemungkinan besar memiliki kamera CCTV ATCS Dishub. Balas hanya numbered list:\n1. Nama Lokasi\nJika tidak tahu sama sekali, balas NOT_FOUND.`
            );
            if (!aiResult || aiResult.includes('NOT_FOUND')) return [];
            const locs = aiResult.split('\n').map(l => l.replace(/^\d+[\.\)]\s*/, '').trim()).filter(l => l.length > 3 && l.length < 80);
            if (locs.length) cache.set(key, { data: locs, time: Date.now() });
            return locs;
        }

        // AI extracts locations from search results
        const context = results.map(r => `${r.title}: ${r.snippet}`).join('\n');
        const prompt = `Dari hasil pencarian berikut tentang CCTV ATCS di ${kota}, ekstrak nama-nama lokasi/jalan/persimpangan yang memiliki kamera CCTV.
Balas HANYA numbered list:
1. Nama Lokasi
(Maksimal 20 item, tanpa penjelasan tambahan)
Jika tidak ada informasi lokasi, balas NOT_FOUND.

Hasil Pencarian:
${context}`;

        const aiResult = await askAI(prompt);
        if (!aiResult || aiResult.includes('NOT_FOUND')) {
            // Fallback to AI general knowledge
            const aiResult2 = await askAI(
                `Sebutkan 10-15 nama jalan atau persimpangan di kota ${kota}, Indonesia yang kemungkinan memiliki kamera CCTV ATCS Dishub. Balas hanya numbered list:\n1. Nama Lokasi\nJika tidak tahu, balas NOT_FOUND.`
            );
            if (!aiResult2 || aiResult2.includes('NOT_FOUND')) return [];
            const locs = aiResult2.split('\n').map(l => l.replace(/^\d+[\.\)]\s*/, '').trim()).filter(l => l.length > 3 && l.length < 80);
            if (locs.length) cache.set(key, { data: locs, time: Date.now() });
            return locs;
        }

        const locations = aiResult.split('\n')
            .map(l => l.replace(/^\d+[\.\)]\s*/, '').trim())
            .filter(l => l.length > 3 && l.length < 80);

        if (locations.length) cache.set(key, { data: locations, time: Date.now() });
        return locations;
    },

    /**
     * Find a CCTV URL for a city and location
     * Strategy: YouTube Live → Google portal search → AI knowledge
     */
    findCctvUrl: async (kota, lokasi) => {
        const key = `url_${kota.toLowerCase()}_${lokasi.toLowerCase()}`;
        if (cache.has(key) && Date.now() - cache.get(key).time < CACHE_TTL) {
            return cache.get(key).data;
        }

        // --- DIRECT CIANJUR GATEWAY FOR SPECIFIC URL ---
        if (kota.toLowerCase() === 'cianjur') {
            log.system(`[CCTV Agent] Looking up Cianjur camera stream for: ${lokasi}`);
            try {
                // Use cached camera list — no need to re-launch Playwright
                const cameraList = await getCianjurCameraList();

                if (cameraList && cameraList.length > 0) {
                    // Use askAI to match closest camera name
                    const matchPrompt = `Berikut adalah daftar nama CCTV yang tersedia:
${cameraList.map((c, i) => `${i}. ${c.name}`).join('\n')}

User mencari lokasi: "${lokasi}"
Pilih 1 nama CCTV terbaik yang paling mendekati/sesuai dengan pencarian user.
Balas HANYA angka indeksnya saja (misal: 12). Jika tidak ada yang cocok sama sekali, balas NOT_FOUND.`;

                    const matchIdxStr = await askAI(matchPrompt, 50);
                    let selectedCam = null;
                    if (matchIdxStr && !matchIdxStr.includes('NOT_FOUND')) {
                        const idxMatch = matchIdxStr.match(/\d+/);
                        if (idxMatch) {
                            const idx = parseInt(idxMatch[0]);
                            if (idx >= 0 && idx < cameraList.length) {
                                selectedCam = cameraList[idx];
                            }
                        }
                    }

                    // String matching: kumpulkan SEMUA kandidat. Satu kamera mati ≠ semua mati
                    // (stream PTZ bertoken & sering 404, kembarannya bisa hidup).
                    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
                    const target = norm(lokasi);
                    const matches = (c) => {
                        const t = norm(c.name);
                        return t.includes(target) || target.includes(t);
                    };
                    let candidates = cameraList.filter(matches);
                    if (!candidates.length) {
                        // longgar: semua kata kunci harus ada (mis. "alun alun" → "Alun-Alun Cianjur")
                        const words = lokasi.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
                        candidates = cameraList.filter((c) => {
                            const t = norm(c.name);
                            return words.length > 0 && words.every((w) => t.includes(w));
                        });
                    }
                    // AI match (kalau ada) diprioritaskan di depan daftar.
                    if (selectedCam && !candidates.some((c) => c.id === selectedCam.id)) {
                        candidates.unshift(selectedCam);
                    }

                    const { default: axiosLib } = await import('axios');
                    const { cctvService } = await import('../services/cctvService.js');
                    let attempted = 0;
                    for (const cam of candidates) {
                        if (attempted >= 5) break;
                        attempted++;
                        try {
                            // uniqueid WAJIB terisi: API menulis baris 'cameraviews' dengan kolom
                            // uniqueid NOT NULL. Kosong → success:false, URL stream tidak keluar.
                            const uniqueid = `arverz-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
                            const apiRes = await axiosLib.get(
                                `https://atcs.cianjurkab.go.id/get-data-live?id=${cam.id}&uniqueid=${encodeURIComponent(uniqueid)}&lat=-6.9175&long=107.1436`,
                                { timeout: 12000, headers: { 'Referer': 'https://atcs.cianjurkab.go.id/' } }
                            );
                            const targetUrl = apiRes.data?.data?.url;
                            if (!apiRes.data?.success || !targetUrl) {
                                log.warn(`[CCTV Agent] Cianjur ${cam.name}: API returned no stream`);
                                continue;
                            }
                            if (!await cctvService.validateUrl(targetUrl)) {
                                log.warn(`[CCTV Agent] Cianjur ${cam.name}: stream offline (${targetUrl})`);
                                continue;
                            }
                            log.success(`[CCTV Agent] Got Cianjur stream URL via API: ${cam.name} → ${targetUrl}`);
                            cache.set(key, { data: targetUrl, time: Date.now() });
                            return targetUrl;
                        } catch (e) {
                            log.warn(`[CCTV Agent] Cianjur ${cam.name} failed: ${e.message}`);
                        }
                    }
                }
            } catch (err) {
                log.warn(`[CCTV Agent] Cianjur direct lookup failed: ${err.message}`);
            }
            // Kota dengan gateway resmi — jangan fallback ke web search generik.
            log.warn(`[CCTV Agent] No stream found for cianjur/${lokasi}. Returning null.`);
            return null;
        }

        if (kota.toLowerCase() === 'bandung') {
            log.system(`[CCTV Agent] Looking up Bandung camera stream for: ${lokasi}`);
            try {
                const targetUrl = await resolveBandungCctvUrl(lokasi);
                if (targetUrl) {
                    cache.set(key, { data: targetUrl, time: Date.now() });
                    return targetUrl;
                }
            } catch (err) {
                log.warn(`[CCTV Agent] Bandung direct lookup failed: ${err.message}`);
            }
            log.warn(`[CCTV Agent] No stream found for bandung/${lokasi}. Returning null.`);
            return null;
        }

        if (isBelitung(kota)) {
            log.system(`[CCTV Agent] Looking up Belitung camera stream for: ${lokasi}`);
            try {
                const targetUrl = await resolveBelitungCctvUrl(lokasi);
                if (targetUrl) {
                    cache.set(key, { data: targetUrl, time: Date.now() });
                    return targetUrl;
                }
            } catch (err) {
                log.warn(`[CCTV Agent] Belitung direct lookup failed: ${err.message}`);
            }
            log.warn(`[CCTV Agent] No stream found for belitung/${lokasi}. Returning null.`);
            return null;
        }

        // 1. Search YouTube Live (most reliable for Indonesian CCTV)
        log.system(`[CCTV Agent] Searching YouTube Live for: ${kota} ${lokasi}`);
        const ytResults = await webSearch(`site:youtube.com CCTV ATCS ${kota} ${lokasi} live`);
        const ytUrl = ytResults.find(r => r.url.includes('youtube.com/watch') || r.url.includes('youtube.com/live'));
        if (ytUrl) {
            log.success(`[CCTV Agent] Found YouTube stream: ${ytUrl.url}`);
            cache.set(key, { data: ytUrl.url, time: Date.now() });
            return ytUrl.url;
        }

        // Try broader YouTube search (without specific location)
        const ytResults2 = await webSearch(`site:youtube.com "CCTV" OR "ATCS" "${kota}" live stream`);
        const ytUrl2 = ytResults2.find(r => r.url.includes('youtube.com/watch') || r.url.includes('youtube.com/live'));
        if (ytUrl2) {
            log.success(`[CCTV Agent] Found YouTube stream (broad): ${ytUrl2.url}`);
            cache.set(key, { data: ytUrl2.url, time: Date.now() });
            return ytUrl2.url;
        }

        // 2. Search for ATCS portal page
        log.system(`[CCTV Agent] Searching ATCS portal for: ${kota} ${lokasi}`);
        const portalResults = await webSearch(`ATCS Dishub ${kota} CCTV ${lokasi} live portal`);

        if (portalResults.length > 0) {
            const context = portalResults.map(r => `Title: ${r.title}\nURL: ${r.url}\nSnippet: ${r.snippet}`).join('\n---\n');
            const prompt = `Dari hasil pencarian berikut, pilih 1 URL terbaik yang merupakan portal ATCS/CCTV resmi untuk ${kota} lokasi ${lokasi}.
Prioritaskan: URL .go.id > portal ATCS > URL relevan lainnya.
Balas HANYA URL (https://...) atau NOT_FOUND.

${context}`;

            const aiResult = await askAI(prompt, 200);
            if (aiResult) {
                const urlMatch = aiResult.match(/https?:\/\/[^\s"'<>\n]+/);
                if (urlMatch) {
                    log.success(`[CCTV Agent] Found portal URL: ${urlMatch[0]}`);
                    cache.set(key, { data: urlMatch[0], time: Date.now() });
                    return urlMatch[0];
                }
            }
        }

        return null;
    }
};
