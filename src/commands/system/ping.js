import { askNineRouter } from '../../ai/openrouter.js';
import { memoryService } from '../../services/memory.js';
import { settings } from '../../config/settings.js';
import { log } from '../../utils/logger.js';
import { db } from '../../services/firebaseService.js';

/**
 * !ping — Health Check 9Router + Firebase
 */
export default async (sock, m, args) => {
    const remoteJid = m.key.remoteJid;
    const startAll = Date.now();
    
    try {
        const { key } = await sock.sendMessage(remoteJid, { text: '🏓 *Pinging services...*' }, { quoted: m });

        const pingWithTimeout = (fn, timeoutMs = 15000) => {
            return Promise.race([
                fn(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), timeoutMs))
            ]);
        };

        const formatResult = (label, latency, error) => {
            if (error) {
                const errMsg = error.message === 'Timeout' ? '⏱️ Timeout' : 
                               error.message?.includes('not configured') ? '🔑 No Key' :
                               `❌ ${error.response?.status || error.message?.substring(0, 30) || 'Error'}`;
                return { label, status: errMsg, ok: false };
            }
            const statusIcon = latency < 3000 ? '🟢' : latency < 8000 ? '🟡' : '🔴';
            return { label, status: `${statusIcon} ${latency}ms`, ok: true };
        };

        const testModels = [
            'openrouter/openrouter/owl-alpha',
            'gemini/gemini-3.5-flash',
            'groq/llama-3.3-70b-versatile',
        ];

        const results = await Promise.allSettled([
            // 9Router — test 3 model berbeda
            ...testModels.map(async (model) => {
                const start = Date.now();
                await pingWithTimeout(() => askNineRouter('hi', model, { 
                    systemInstruction: 'respond with ok' 
                }), 20000);
                return { label: `🤖 9R ${model.split('/').pop()}`, latency: Date.now() - start };
            }),
            // Firebase Firestore
            (async () => {
                const start = Date.now();
                await pingWithTimeout(() => db.listCollections(), 10000);
                return { label: '🔥 Firebase', latency: Date.now() - start };
            })(),
        ]);

        const rows = results.map((r, i) => {
            if (r.status === 'fulfilled') {
                return formatResult(r.value.label, r.value.latency, null);
            } else {
                const labels = [...testModels.map(m => `🤖 9R ${m.split('/').pop()}`), '🔥 Firebase'];
                return formatResult(labels[i], 0, r.reason);
            }
        });

        const totalLat = Date.now() - startAll;
        const onlineCount = rows.filter(r => r.ok).length;
        const totalCount = rows.length;
        const nineRouterOk = rows.slice(0, 3).some(r => r.ok);

        let activeRoute = '❌ All Down';
        if (nineRouterOk) activeRoute = '🟢 9Router (Aruthtale)';

        const report = 
            `📊 *HEALTH CHECK* 📊\n\n` +
            rows.map(r => `${r.label}: \`${r.status}\``).join('\n') +
            `\n\n🎯 *Active Route:* ${activeRoute}\n` +
            `📡 *Online:* ${onlineCount}/${totalCount} services\n` +
            `⚡ *Total Ping:* \`${totalLat}ms\`\n` +
            `🔑 9Router Key: ${settings.nineRouterKey ? '✅' : '❌'}`;

        await sock.sendMessage(remoteJid, { text: report, edit: key });
        
    } catch (error) {
        log.error('Ping command failed:', error.message);
        await sock.sendMessage(remoteJid, { text: `❌ *Ping Failed:* ${error.message}` });
    }
};
