import { AI_MODELS, COMMAND_TASK_MAP } from './models.js';
import { askNineRouter } from './openrouter.js';
import { classifyIntent } from './classifier.js';
import { log } from '../utils/logger.js';
import { knowledgeService } from '../services/knowledge.js';
import { insert } from '../services/firebaseService.js';
import { settings } from '../config/settings.js';

/**
 * Smart AI Router v3.0 — 9Router Only (Aruthtale)
 *
 * Flow:
 * Pesan masuk → Classify Task → Ambil model chain
 * → Coba model satu per satu via 9Router
 * → Return response pertama yang berhasil
 */
export const aiRouter = {

    route: async (prompt, options = {}) => {
        // Audio always goes to Gemini via 9Router
        if (options.audio) {
            log.ai('[Router] 🎵 Audio detected → 9Router (Gemini)');
            const result = await askNineRouter(prompt, 'gemini/gemini-2.0-flash-exp', { ...options });
            return { ...result, model: 'gemini-native-audio', provider: '9router', tier: 0 };
        }

        // Determine task
        let task = options.task || 'AUTO';
        if (task === 'AUTO') {
            task = classifyIntent(prompt);
        }

        // Auto-Context for Project Queries
        if (task === 'PROJECT') {
            try {
                log.ai('[Router] 📂 Auto-fetching context for "ai-wa-bot"...');
                const context = await knowledgeService.getProjectDetail('ai-wa-bot');
                prompt = `[CONTEXT PROYEK SAAT INI (ai-wa-bot)]\n${context}\n\nPERTANYAAN USER: ${prompt}`;
            } catch (err) {
                log.warn('Failed to auto-fetch project context:', err.message);
            }
        }

        // Auto-detect vision task
        if (options.image && task === 'GENERAL') {
            task = 'VISION';
        }

        // Get model chain for this task
        const modelConfig = AI_MODELS[task] || AI_MODELS.GENERAL;
        const chain = modelConfig.chain;

        log.ai(`[Router] 🎯 Task: ${task} (${modelConfig.name})`);
        log.ai(`[Router] 📋 Chain: ${chain.length} models`);

        let lastError = null;

        for (const config of chain) {
            const startTime = Date.now();
            try {
                log.ai(`[Router] Trying: ${config.id}`);

                // Sanitize history: remove poisoned model identity responses
                let history = options.history;
                if (history && history.length > 0) {
                    const modelNamePattern = /(?:menggunakan model|using model|model.*(?:gemini|gpt|llama|deepseek|glm|mistral|minimax|kimi))/i;
                    history = history.filter(m => {
                        const content = m.content || m.parts?.[0]?.text || '';
                        const role = m.role === 'model' ? 'assistant' : m.role;
                        return !(role === 'assistant' && modelNamePattern.test(content));
                    });
                }

                const result = await askNineRouter(prompt, config.id, {
                    history: history,
                    systemInstruction: options.systemInstruction,
                    image: options.image,
                    audio: options.audio,
                });

                // Validate response
                if (result.text && !result.text.includes('[Error]')) {
                    const latency = Date.now() - startTime;
                    log.ai(`[Router] ✅ Success: ${config.id}`);

                    // Track analytics (fire and forget)
                    (async () => {
                        const { error: dbError } = await insert('ai_metrics', {
                            provider: '9router',
                            model: config.id,
                            status: 'success',
                            latency: latency
                        });
                        if (dbError) log.error('Analytics DB Error:', dbError.message);
                    })();

                    return {
                        ...result,
                        model: config.id,
                        provider: '9router',
                    };
                }

                throw new Error('Empty or error response');

            } catch (error) {
                const latency = Date.now() - startTime;
                lastError = error;
                const status = error.response?.status || error.message;
                log.warn(`[Router] ❌ ${config.id} failed: ${status}`);

                // Track analytics error (fire and forget)
                (async () => {
                    const { error: dbError } = await insert('ai_metrics', {
                        provider: '9router',
                        model: config.id,
                        status: 'error',
                        latency: latency
                    });
                    if (dbError) log.error('Analytics DB Error:', dbError.message);
                })();
            }
        }

        // All models failed
        log.ai('[Router] 🆘 All models failed');
        return {
            text: `❌ *Semua AI Model sedang tidak tersedia.*\n\nCoba lagi dalam beberapa menit.`,
            usage: { totalTokenCount: 0 },
            model: 'none',
            provider: 'none',
        };
    }
};

export default aiRouter;
