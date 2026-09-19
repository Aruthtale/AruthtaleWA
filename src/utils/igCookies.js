import fs from 'fs';
import { CookieJar } from 'tough-cookie';

const IG_HOST = 'https://www.instagram.com/';

const addCookie = (jar, name, value, domain = '.instagram.com') => {
    if (!name || value == null || value === '') return;
    jar.setCookieSync(`${name}=${value}; Domain=${domain}; Path=/`, IG_HOST);
};

/** Netscape cookies.txt (export extension browser) */
export const parseNetscapeCookies = (content) => {
    const jar = new CookieJar();

    for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;

        const parts = trimmed.split('\t');
        if (parts.length < 7) continue;

        const [domain, , cookiePath, , , name, ...valueParts] = parts;
        if (!domain?.includes('instagram.com')) continue;

        addCookie(jar, name, valueParts.join('\t'), domain.startsWith('.') ? domain : `.${domain}`);
    }

    return jar;
};

/** JSON array dari DevTools / extension cookie editor */
export const parseJsonCookies = (data) => {
    const jar = new CookieJar();
    const list = Array.isArray(data) ? data : data?.cookies || [];

    for (const c of list) {
        if (!c?.domain?.includes('instagram.com')) continue;
        addCookie(jar, c.name, c.value, c.domain.startsWith('.') ? c.domain : `.${c.domain}`);
    }

    return jar;
};

export const loadInstagramCookieJar = (filePath) => {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) throw new Error('File cookies kosong');

    let jar;
    if (raw.startsWith('[') || raw.startsWith('{')) {
        jar = parseJsonCookies(JSON.parse(raw));
    } else {
        jar = parseNetscapeCookies(raw);
    }

    const serialized = jar.serializeSync();
    const cookies = serialized.cookies || [];
    const names = new Set(cookies.map((c) => c.key || c.name));

    if (!names.has('sessionid') || !names.has('ds_user_id')) {
        throw new Error('Cookies tidak lengkap. Pastikan export dari instagram.com (butuh sessionid & ds_user_id).');
    }

    return jar;
};
