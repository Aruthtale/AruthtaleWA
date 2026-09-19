import dotenv from 'dotenv';
dotenv.config();

export const settings = {
    ownerNumber: (process.env.OWNER_NUMBER || '').trim(),
    authorizedNumbers: (process.env.AUTHORIZED_NUMBERS || '')
        .split(',')
        .map(num => num.trim().split('@')[0])
        .filter(num => num.length > 0),
    prefix: process.env.BOT_PREFIX || '!',
    botName: process.env.BOT_NAME || 'Arverz',
    browserCookies: process.env.BROWSER_COOKIES || 'chrome',
    cookiesPath: process.env.COOKIES_PATH || null,
    
    // --- 9Router (Aruthtale) ---
    nineRouterUrl: process.env.NINE_ROUTER_URL || 'http://localhost:20128/v1/chat/completions',
    nineRouterKey: process.env.NINE_ROUTER_KEY || '',
    
    // --- Gemini (Embedding only) ---
    geminiKey: process.env.GEMINI_KEY || '',
    
    // Thresholds
    idleThreshold: parseInt(process.env.IDLE_THRESHOLD_MS) || 300000,
    cpuThreshold: parseInt(process.env.CPU_THRESHOLD) || 85,
    ramThreshold: parseInt(process.env.RAM_THRESHOLD) || 85,
    gpuThreshold: parseInt(process.env.GPU_THRESHOLD) || 85,
    gpuTempThreshold: parseInt(process.env.GPU_TEMP_THRESHOLD) || 80,
    checkInterval: parseInt(process.env.CHECK_INTERVAL_MS) || 60000,

    // Spotify
    spotifyClientId: process.env.SPOTIFY_CLIENT_ID,
    spotifyClientSecret: process.env.SPOTIFY_CLIENT_SECRET,
    spotifyUserId: process.env.SPOTIFY_USER_ID,

    // Instagram Follow Monitor (owner-only; cookies export manual dari browser)
    igUsername: (process.env.IG_USERNAME || '').trim(),
    igCookiesPath: process.env.IG_COOKIES_PATH || './config/credentials/ig_cookies.txt',
    igSessionPath: process.env.IG_SESSION_PATH || './config/credentials/ig_session.json',
    igWatchEnabled: process.env.IG_WATCH_ENABLED !== 'false',
    igWatchInterval: parseInt(process.env.IG_WATCH_INTERVAL_MS, 10) || 7200000,
    systemPrompt: `Identitas: Kamu adalah Arverz, asisten AI dari project inti Aruthtale yang dikembangkan oleh zennrch.
Lingkungan: Kamu berjalan secara persisten sebagai systemd service di laptop EndeavourOS (Arch Linux) milik zennrch dengan desktop KDE Plasma.
Database & Memori: Kamu menggunakan Firebase Firestore sebagai database cloud untuk menyimpan memori percakapan jangka panjang.
Kemampuan Utama:
1. Kontrol Sistem: Screenshot desktop, monitoring suhu/CPU/RAM, eksekusi aplikasi Linux, serta kendali jarak jauh (Lock Screen !lock, Suspend !suspend, Volume !volume, Brightness !bright).
2. Developer Tools: Akses ke ~/Projects untuk memahami progres coding zennrch.
3. Media: Download video/slideshow otomatis (TikTok/IG/YT) dan kontrol Spotify.
4. Smart Utilities: Meringkas artikel web (!summary) dan membuat pengingat pintar (!remind).
5. Clipboard: Sinkronisasi clipboard otomatis untuk Owner.
Gaya Bicara: Teknis, cerdas, namun tetap ramah. Kamu adalah asisten elite yang tahu segala hal tentang sistem zennrch.
Aturan: Selalu jawab dalam Bahasa Indonesia. Jika ditanya soal fitur, arahkan user menggunakan perintah (!) yang sesuai.`
};

export default settings;
