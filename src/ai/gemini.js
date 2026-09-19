import { settings } from '../config/settings.js';
import { log } from '../utils/logger.js';

const embeddingCache = new Map();

/**
 * Embed Text for Vector Search (Gemini Embedding)
 * 
 * NOTE: Ini satu-satunya fungsi yang masih langsung ke Google API.
 * Embedding model (gemini-embedding-2) belum tersedia di 9Router.
 * Jika 9Router sudah support embeddings, ganti ke askNineRouter.
 */
export const embedText = async (text) => {
    if (!text) return null;
    const cacheKey = text.trim();
    if (embeddingCache.has(cacheKey)) return embeddingCache.get(cacheKey);

    try {
        const model = "gemini-embedding-2";
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${settings.geminiKey}`;

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                content: { parts: [{ text }] }
            })
        });

        if (!response.ok) {
            throw new Error(`Embedding Error: ${response.status}`);
        }
        const data = await response.json();
        const embedding = data.embedding.values;

        if (embeddingCache.size > 500) embeddingCache.delete(embeddingCache.keys().next().value);
        embeddingCache.set(cacheKey, embedding);

        return embedding;
    } catch (error) {
        log.error('[Gemini Embed] Failed:', error.message);
        throw error;
    }
};
