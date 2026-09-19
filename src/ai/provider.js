import { aiRouter } from './router.js';
import { log } from '../utils/logger.js';

export const aiProvider = {
    /**
     * Main entry point - routes to the best model via 9Router
     * @param {string} prompt
     * @param {object} options - { task, history, systemInstruction, image, audio }
     * @returns {object} { text, usage, model }
     */
    chat: async (prompt, options = {}) => {
        return await aiRouter.route(prompt, options);
    },

    /**
     * Direct 9Router access (for system commands / tool calling)
     */
    chatWithTools: async (prompt, options = {}) => {
        try {
            return await aiRouter.route(prompt, { ...options, task: 'AUTOMATION' });
        } catch (error) {
            log.error('9Router with tools failed:', error.message);
            throw error;
        }
    }
};

export default aiProvider;
