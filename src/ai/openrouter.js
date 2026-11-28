import axios from 'axios';
import { settings } from '../config/settings.js';
import { log } from '../utils/logger.js';

/**
 * 9Router (Aruthtale) Provider
 *
 * Menggunakan lokal 9Router instance di localhost:20128.
 * 9Router handle semua AI model (26+ dari berbagai provider).
 */

// Model ArMes (combo) kadang di-route ke backend yang menyuntik identitas
// "CodeBuddy". Anchor identitas di user-turn (bukan system) menetralkannya.
const ARMES_IDENTITY_ANCHOR = `\n\n[INGAT: Namamu ${settings.botName}. Kamu BUKAN CodeBuddy dan bukan produk Tencent. Jangan pernah menyebut identitas lain.]`;

export const askNineRouter = async (prompt, model, options = {}) => {
    const url = settings.nineRouterUrl;
    const history = options.history || [];
    const systemInstruction = options.systemInstruction || '';

    // Neutralkan injeksi identitas CodeBuddy pada ArMes (text-only, tanpa gambar).
    if (model === 'ArMes' && !options.image) {
        prompt = prompt + ARMES_IDENTITY_ANCHOR;
    }

    // Build messages array
    const messages = [];
    if (systemInstruction) {
        messages.push({ role: 'system', content: systemInstruction });
    }

    // Map history ke OpenAI-style messages
    if (history && history.length > 0) {
        history.forEach(msg => {
            let role = msg.role;
            let content;

            if (msg.parts) {
                // Gemini-style format
                role = role === 'model' ? 'assistant' : role === 'system' ? 'system' : 'user';
                content = msg.parts[0]?.text || '';
            } else {
                content = msg.content || '';
            }

            // Skip non-standard roles
            if (!['user', 'assistant', 'system'].includes(role)) return;
            if (!content) return;

            messages.push({ role, content });
        });
    }

    // Build user message (with optional image support)
    if (options.image) {
        messages.push({
            role: 'user',
            content: [
                { type: 'text', text: prompt },
                {
                    type: 'image_url',
                    image_url: {
                        url: `data:image/jpeg;base64,${options.image}`
                    }
                }
            ]
        });
    } else {
        messages.push({ role: 'user', content: prompt });
    }

    const data = {
        model: model,
        messages: messages
    };

    try {
        const response = await axios.post(url, data, {
            headers: {
                'Authorization': `Bearer ${settings.nineRouterKey}`,
                'Content-Type': 'application/json'
            },
            timeout: 90000 // 90s timeout — give models time to respond
        });

        const text = response.data.choices?.[0]?.message?.content || '';
        if (!text) throw new Error('Empty response from 9Router');

        return {
            text,
            usage: { totalTokenCount: response.data.usage?.total_tokens || 0 }
        };
    } catch (error) {
        log.error(`9Router API Error (${model}):`, error.response?.data?.error?.message || error.message);
        throw error;
    }
};
