import axios from 'axios';
import crypto from 'crypto';
import { exec } from 'child_process';
import { promisify } from 'util';
import { log } from '../utils/logger.js';

const execAsync = promisify(exec);
const HOLEHE_PATH = '/home/zennrch/.local/bin/holehe';
const TIMEOUT = 8000;

const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Platform-specific checkers that attempt to find registration AND username/nickname.
 * Each returns: { found: boolean, username?: string, extra?: string }
 */
const platformChecks = {
    // --- GitHub: Public API, returns username + profile URL ---
    github: async (email) => {
        try {
            const res = await axios.get(`https://api.github.com/search/users?q=${encodeURIComponent(email)}+in:email`, {
                timeout: TIMEOUT,
                headers: { 'User-Agent': ua, 'Accept': 'application/vnd.github.v3+json' }
            });
            if (res.data?.total_count > 0) {
                const user = res.data.items[0];
                return { found: true, username: user.login, extra: user.html_url };
            }
        } catch (_) {}
        return { found: false };
    },

    // --- Gravatar: MD5 hash lookup, returns profile info ---
    gravatar: async (email) => {
        try {
            const hash = crypto.createHash('md5').update(email.trim().toLowerCase()).digest('hex');
            const res = await axios.get(`https://en.gravatar.com/${hash}.json`, {
                timeout: TIMEOUT,
                headers: { 'User-Agent': ua }
            });
            if (res.data?.entry?.[0]) {
                const entry = res.data.entry[0];
                const displayName = entry.displayName || entry.preferredUsername || null;
                return { found: true, username: displayName, extra: entry.profileUrl };
            }
        } catch (err) {
            if (err.response?.status === 404) return { found: false };
        }
        return { found: false };
    },

    // --- Discord: Check via register endpoint ---
    discord: async (email) => {
        try {
            const res = await axios.post('https://discord.com/api/v9/auth/register', {
                email,
                username: 'osint_check_' + Date.now(),
                password: 'Aa1!' + crypto.randomBytes(8).toString('hex'),
                consent: true
            }, {
                timeout: TIMEOUT,
                headers: { 'User-Agent': ua, 'Content-Type': 'application/json' },
                validateStatus: () => true
            });
            // If email is already registered, Discord returns specific error
            const errors = res.data?.errors?.email?._errors || [];
            const emailTaken = errors.some(e => e.code === 'EMAIL_ALREADY_REGISTERED');
            if (emailTaken) {
                return { found: true };
            }
        } catch (_) {}
        return { found: false };
    },

    // --- Spotify: Login check (email existence) ---
    spotify: async (email) => {
        try {
            const res = await axios.get(`https://spclient.wg.spotify.com/signup/public/v1/account?validate=1&email=${encodeURIComponent(email)}`, {
                timeout: TIMEOUT,
                headers: { 'User-Agent': ua },
                validateStatus: () => true
            });
            if (res.data?.status === 20) {
                return { found: true };
            }
        } catch (_) {}
        return { found: false };
    },

    // --- Instagram: Register check ---
    instagram: async (email) => {
        try {
            const res = await axios.post('https://www.instagram.com/api/v1/web/accounts/web_create_ajax/attempt/', 
                new URLSearchParams({ email }).toString(), {
                timeout: TIMEOUT,
                headers: { 
                    'User-Agent': ua, 
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'X-CSRFToken': 'missing',
                    'Referer': 'https://www.instagram.com/accounts/emailsignup/'
                },
                validateStatus: () => true
            });
            const errors = res.data?.errors?.email || [];
            if (errors.some(e => e.code === 'email_is_taken' || (typeof e === 'string' && e.includes('used')))) {
                return { found: true };
            }
        } catch (_) {}
        return { found: false };
    },

    // --- TikTok: Login check via email ---
    tiktok: async (email) => {
        try {
            const res = await axios.get(`https://www.tiktok.com/api/user/check_email_registered/?email=${encodeURIComponent(email)}`, {
                timeout: TIMEOUT,
                headers: { 'User-Agent': ua },
                validateStatus: () => true
            });
            if (res.data?.data?.is_registered === true) {
                return { found: true };
            }
        } catch (_) {}
        return { found: false };
    },

    // --- Twitter/X: Check via sign-up flow ---
    twitter: async (email) => {
        try {
            const res = await axios.post('https://api.twitter.com/i/users/email_available.json',
                null, {
                params: { email },
                timeout: TIMEOUT,
                headers: { 
                    'User-Agent': ua,
                    'Authorization': 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs=1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA'
                },
                validateStatus: () => true
            });
            if (res.data?.valid === false) {
                return { found: true }; // valid=false means email is already taken
            }
        } catch (_) {}
        return { found: false };
    },

    // --- Pinterest: Register check ---
    pinterest: async (email) => {
        try {
            const res = await axios.get(`https://www.pinterest.com/resource/EmailExistsResource/get/?data=${encodeURIComponent(JSON.stringify({ options: { email } }))}`, {
                timeout: TIMEOUT,
                headers: { 'User-Agent': ua },
                validateStatus: () => true
            });
            if (res.data?.resource_response?.data === true) {
                return { found: true };
            }
        } catch (_) {}
        return { found: false };
    },

    // --- Duolingo: Public profile by email lookup ---
    duolingo: async (email) => {
        try {
            const res = await axios.get(`https://www.duolingo.com/2017-06-30/users?email=${encodeURIComponent(email)}`, {
                timeout: TIMEOUT,
                headers: { 'User-Agent': ua },
                validateStatus: () => true
            });
            if (res.data?.users?.[0]) {
                return { found: true, username: res.data.users[0].username };
            }
        } catch (_) {}
        return { found: false };
    },

    // --- Snapchat: Check via signup flow ---
    snapchat: async (email) => {
        try {
            const res = await axios.post('https://accounts.snapchat.com/accounts/merlin/validate_email', 
                new URLSearchParams({ email }).toString(), {
                timeout: TIMEOUT,
                headers: { 
                    'User-Agent': ua, 
                    'Content-Type': 'application/x-www-form-urlencoded' 
                },
                validateStatus: () => true
            });
            if (res.data?.error_message?.includes('email is already') || res.data?.status === 'USED') {
                return { found: true };
            }
        } catch (_) {}
        return { found: false };
    },
};

/**
 * Run holehe with CSV output and parse results from CSV (most reliable)
 */
const runHolehe = async (email) => {
    const results = [];
    try {
        // Capture both stdout and stderr; holehe prints [+] lines to stderr
        const { stdout, stderr } = await execAsync(
            `${HOLEHE_PATH} ${email} --no-color --no-clear -C 2>&1`,
            { timeout: 120000, cwd: '/tmp', maxBuffer: 1024 * 1024 }
        );
        
        const combined = stdout + '\n' + (stderr || '');

        // 1. Primary: Parse CSV file (most reliable source of truth)
        const csvFiles = (await execAsync('ls /tmp/holehe_*_results.csv 2>/dev/null', { timeout: 5000 }).catch(() => ({ stdout: '' }))).stdout.trim();
        if (csvFiles) {
            const csvPath = csvFiles.split('\n')[0];
            const csvContent = (await execAsync(`cat "${csvPath}"`, { timeout: 5000 })).stdout;
            const csvLines = csvContent.trim().split('\n');
            // header: name,domain,method,frequent_rate_limit,rateLimit,exists,emailrecovery,phoneNumber,others
            for (let i = 1; i < csvLines.length; i++) {
                const cols = csvLines[i].split(',');
                if (cols.length >= 6 && cols[5] === 'True') {
                    results.push({
                        platform: cols[1], // domain
                        found: true,
                        emailRecovery: cols[6] || null,
                        phoneNumber: cols[7] || null,
                        source: 'holehe'
                    });
                }
            }
            // Cleanup CSV
            await execAsync(`rm -f "${csvPath}"`).catch(() => {});
        }

        // 2. Fallback: If CSV parsing yielded nothing, parse [+] lines from combined output
        if (results.length === 0) {
            const lines = combined.split('\n');
            for (const line of lines) {
                if (line.startsWith('[+]') && !line.includes('Email used')) {
                    const siteName = line.replace('[+]', '').trim();
                    if (siteName && siteName.length > 2) {
                        results.push({
                            platform: siteName,
                            found: true,
                            source: 'holehe'
                        });
                    }
                }
            }
        }

        log.info(`[OSINT] Holehe found ${results.length} registrations`);
    } catch (err) {
        log.warn(`[OSINT] Holehe error: ${err.message}`);
        // Even on error, try to parse CSV if it was created
        try {
            const csvFiles = (await execAsync('ls /tmp/holehe_*_results.csv 2>/dev/null', { timeout: 5000 }).catch(() => ({ stdout: '' }))).stdout.trim();
            if (csvFiles) {
                const csvPath = csvFiles.split('\n')[0];
                const csvContent = (await execAsync(`cat "${csvPath}"`, { timeout: 5000 })).stdout;
                const csvLines = csvContent.trim().split('\n');
                for (let i = 1; i < csvLines.length; i++) {
                    const cols = csvLines[i].split(',');
                    if (cols.length >= 6 && cols[5] === 'True') {
                        results.push({
                            platform: cols[1],
                            found: true,
                            emailRecovery: cols[6] || null,
                            phoneNumber: cols[7] || null,
                            source: 'holehe'
                        });
                    }
                }
                await execAsync(`rm -f "${csvPath}"`).catch(() => {});
            }
        } catch (_) {}
    }
    return results;
};

/**
 * Run all custom platform checks concurrently
 */
const runCustomChecks = async (email) => {
    const results = [];
    const checks = Object.entries(platformChecks);
    
    const settled = await Promise.allSettled(
        checks.map(async ([name, fn]) => {
            try {
                const result = await fn(email);
                return { name, ...result };
            } catch (err) {
                return { name, found: false };
            }
        })
    );

    for (const s of settled) {
        if (s.status === 'fulfilled' && s.value.found) {
            results.push({
                platform: name2domain(s.value.name),
                found: true,
                username: s.value.username || null,
                extra: s.value.extra || null,
                source: 'engine'
            });
        }
    }
    return results;
};

const name2domain = (name) => {
    const map = {
        github: 'github.com',
        gravatar: 'gravatar.com',
        discord: 'discord.com',
        spotify: 'spotify.com',
        instagram: 'instagram.com',
        tiktok: 'tiktok.com',
        twitter: 'twitter.com',
        pinterest: 'pinterest.com',
        duolingo: 'duolingo.com',
        snapchat: 'snapchat.com',
    };
    return map[name] || name;
};

/**
 * Merge holehe results with custom engine results (deduplicate by domain)
 */
const mergeResults = (holeheResults, customResults) => {
    const merged = new Map();
    
    // Add holehe results first
    for (const r of holeheResults) {
        merged.set(r.platform, r);
    }
    
    // Merge/override with custom results (they have richer data)
    for (const r of customResults) {
        const existing = merged.get(r.platform);
        if (existing) {
            // Enrich existing with username if available
            if (r.username) existing.username = r.username;
            if (r.extra) existing.extra = r.extra;
        } else {
            merged.set(r.platform, r);
        }
    }
    
    return Array.from(merged.values());
};

/**
 * Main OSINT Email function
 * Returns: { results: Array<{platform, found, username?, extra?, source}>, totalChecked: number }
 */
export const osintEmailEngine = {
    investigate: async (email) => {
        log.info(`[OSINT Engine] Starting email investigation: ${email}`);
        
        // Run holehe and custom checks in parallel
        const [holeheResults, customResults] = await Promise.all([
            runHolehe(email),
            runCustomChecks(email)
        ]);

        const merged = mergeResults(holeheResults, customResults);
        
        log.success(`[OSINT Engine] Done. Holehe: ${holeheResults.length}, Custom: ${customResults.length}, Total unique: ${merged.length}`);
        
        return {
            results: merged,
            totalChecked: 121 + Object.keys(platformChecks).length,
            holeheCount: holeheResults.length,
            customCount: customResults.length
        };
    }
};
