import dotenv from 'dotenv';
dotenv.config();

import { IgApiClient } from 'instagram-private-api';
import { loadInstagramCookieJar } from './src/utils/igCookies.js';
import fs from 'fs';

(async () => {
    try {
        const ig = new IgApiClient();
        ig.state.generateDevice(process.env.IG_USERNAME || 'Aruthtale');
        
        if (!fs.existsSync('./config/credentials/ig_cookies.txt')) {
            console.log("File cookies tidak ditemukan.");
            return;
        }

        const jar = loadInstagramCookieJar('./config/credentials/ig_cookies.txt');
        await ig.state.deserializeCookieJar(jar.serializeSync());
        
        const me = await ig.account.currentUser();
        console.log("✅ Berhasil! Sesi valid untuk akun:", me.username);
    } catch (e) {
        console.error("❌ Error:", e.message);
    }
})();
