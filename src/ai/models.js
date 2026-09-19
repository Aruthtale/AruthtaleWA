/**
 * AI Model Registry v3.0 — 9Router (Aruthtale)
 *
 * Semua model route melalui 9Router localhost:20128.
 * 9Router yang handle round-robin / fallback internal.
 *
 * ArMes Combo: 26 models dari berbagai provider.
 */

// ============================================================
// ALL MODELS — 9Router model IDs
// ============================================================
export const MODELS = {
    // --- Core Chat & General ---
    OWL_ALPHA:           'openrouter/openrouter/owl-alpha',
    NEX_N2_PRO:          'openrouter/nex-agi/nex-n2-pro:free',
    QD_DMODEL:           'qd/dmodel',
    QD_QMODEL:           'qd/qmodel_latest',
    
    // --- Coding ---
    QWEN3_CODER:         'openrouter/qwen/qwen3-coder:free',
    
    // --- Gemini Family ---
    GEMINI_3_FLASH:      'gc/gemini-3-flash-preview',
    GEMINI_3_5_FLASH:    'gemini/gemini-3.5-flash',
    
    // --- Groq Family ---
    LLAMA_4_MAVERICK:    'groq/meta-llama/llama-4-maverick-17b-128e-instruct',
    LLAMA_3_3_70B:       'groq/llama-3.3-70b-versatile',
    
    // --- OpenRouter Free Tier ---
    GEMMA_4_26B:         'openrouter/google/gemma-4-26b-a4b-it:free',
    GEMMA_4_31B:         'openrouter/google/gemma-4-31b-it:free',
    GPT_OSS_120B:        'openrouter/openai/gpt-oss-120b:free',
    GPT_OSS_20B:         'openrouter/openai/gpt-oss-20b:free',
    QWEN3_NEXT_80B:      'openrouter/qwen/qwen3-next-80b-a3b-instruct:free',
    
    // --- NVIDIA Nemotron Family ---
    NEMOTRON_ULTRA_550B: 'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free',
    NEMOTRON_SUPER_120B: 'openrouter/nvidia/nemotron-3-super-120b-a12b:free',
    NEMOTRON_NANO_OMNI:  'openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    NEMOTRON_NANO_30B:   'openrouter/nvidia/nemotron-3-nano-30b-a3b:free',
    NEMOTRON_NANO_VL:    'openrouter/nvidia/nemotron-nano-12b-v2-vl:free',
    NEMOTRON_SAFETY:     'openrouter/nvidia/nemotron-3.5-content-safety:free',
    
    // --- Audio/Music ---
    LYRIA_3_PRO:         'openrouter/google/lyria-3-pro-preview',
    LYRIA_3_CLIP:        'openrouter/google/lyria-3-clip-preview',
    
    // --- Poolside ---
    LAGUNA_XS:           'openrouter/poolside/laguna-xs.2:free',
    LAGUNA_M:            'openrouter/poolside/laguna-m.1:free',
    
    // --- Auto Route ---
    OPENROUTER_FREE:     'openrouter/openrouter/free',
};

// ============================================================
// TASK-BASED MODEL CHAINS
// Urutan = prioritas. 9Router akan coba satu per satu sampai dapat response.
// ============================================================
export const AI_MODELS = {

    // === 💻 Coding & Agentic AI ===
    CODE: {
        name: 'Coding & Agentic AI',
        chain: [
            { id: MODELS.QWEN3_CODER },
            { id: MODELS.GPT_OSS_120B },
            { id: MODELS.LLAMA_4_MAVERICK },
            { id: MODELS.GEMINI_3_5_FLASH },
            { id: MODELS.GPT_OSS_20B },
            { id: MODELS.OWL_ALPHA },
        ]
    },

    // === 💬 Light / Casual Chat (FREE — hemat token) ===
    LIGHT: {
        name: 'Casual Chat & Quick Questions',
        chain: [
            { id: MODELS.NEMOTRON_NANO_30B },
            { id: MODELS.GEMMA_4_26B },
            { id: MODELS.NEMOTRON_NANO_OMNI },
            { id: MODELS.GPT_OSS_20B },
            { id: MODELS.LLAMA_3_3_70B },       // paid fallback
            { id: MODELS.GEMINI_3_5_FLASH },     // paid fallback
        ]
    },

    // === 🧠 General Reasoning & Chat ===
    GENERAL: {
        name: 'General Reasoning & Chat',
        chain: [
            { id: MODELS.NEMOTRON_SUPER_120B },   // free, strong reasoning
            { id: MODELS.GPT_OSS_120B },           // free
            { id: MODELS.QWEN3_NEXT_80B },         // free
            { id: MODELS.GEMMA_4_31B },            // free
            { id: MODELS.OWL_ALPHA },              // free
            { id: MODELS.NEX_N2_PRO },             // free
            { id: MODELS.GEMINI_3_5_FLASH },       // paid fallback
            { id: MODELS.LLAMA_3_3_70B },          // paid fallback
            { id: MODELS.OPENROUTER_FREE },        // last resort
        ]
    },

    // === 🤖 Multimodal (Vision / Image Analysis) ===
    VISION: {
        name: 'Multimodal Vision',
        chain: [
            { id: MODELS.NEMOTRON_NANO_VL },       // free, vision-native
            { id: MODELS.GEMMA_4_31B },            // free
            { id: MODELS.GEMMA_4_26B },            // free
            { id: MODELS.GEMINI_3_5_FLASH },       // paid fallback
            { id: MODELS.GEMINI_3_FLASH },         // paid fallback
            { id: MODELS.LLAMA_4_MAVERICK },       // paid fallback
        ]
    },

    // === 🐛 Debugging & Deep Thinking ===
    DEBUG: {
        name: 'Deep Thinking Debug',
        chain: [
            { id: MODELS.GPT_OSS_120B },
            { id: MODELS.LLAMA_4_MAVERICK },
            { id: MODELS.NEMOTRON_SUPER_120B },
            { id: MODELS.GEMINI_3_5_FLASH },
            { id: MODELS.NEMOTRON_ULTRA_550B },
            { id: MODELS.OWL_ALPHA },
        ]
    },

    // === 🖥️ Frontend & UI/UX ===
    FRONTEND: {
        name: 'Frontend & UI/UX',
        chain: [
            { id: MODELS.GEMMA_4_31B },
            { id: MODELS.QWEN3_CODER },
            { id: MODELS.GEMINI_3_5_FLASH },
            { id: MODELS.LLAMA_4_MAVERICK },
            { id: MODELS.LLAMA_3_3_70B },
            { id: MODELS.GPT_OSS_120B },
            { id: MODELS.OWL_ALPHA },
        ]
    },

    // === ⚙️ Backend & Architecture ===
    BACKEND: {
        name: 'Backend & Architecture',
        chain: [
            { id: MODELS.GPT_OSS_120B },
            { id: MODELS.QWEN3_CODER },
            { id: MODELS.GEMINI_3_5_FLASH },
            { id: MODELS.LLAMA_4_MAVERICK },
            { id: MODELS.NEMOTRON_SUPER_120B },
            { id: MODELS.OWL_ALPHA },
        ]
    },

    // === 🐧 Linux & Tech Support ===
    TECH: {
        name: 'Linux & Tech Support',
        chain: [
            { id: MODELS.NEMOTRON_NANO_OMNI },     // free, good for tech
            { id: MODELS.GPT_OSS_120B },           // free
            { id: MODELS.GEMMA_4_31B },            // free
            { id: MODELS.LLAMA_4_MAVERICK },       // free
            { id: MODELS.GEMINI_3_5_FLASH },       // paid fallback
            { id: MODELS.LLAMA_3_3_70B },          // paid fallback
            { id: MODELS.OWL_ALPHA },              // last resort
        ]
    },

    // === 🤖 System Automation (Owner-only) ===
    AUTOMATION: {
        name: 'System Automation',
        chain: [
            { id: MODELS.NEMOTRON_NANO_OMNI },     // free, fast for commands
            { id: MODELS.GPT_OSS_120B },           // free
            { id: MODELS.LLAMA_4_MAVERICK },       // free
            { id: MODELS.GEMINI_3_5_FLASH },       // paid fallback
            { id: MODELS.GEMINI_3_FLASH },         // paid fallback
            { id: MODELS.OWL_ALPHA },              // last resort
        ]
    },

    // === 📂 Project Context ===
    PROJECT: {
        name: 'Project Context',
        chain: [
            { id: MODELS.GEMINI_3_5_FLASH },
            { id: MODELS.GEMINI_3_FLASH },
            { id: MODELS.GPT_OSS_120B },
            { id: MODELS.QWEN3_CODER },
            { id: MODELS.LLAMA_3_3_70B },
            { id: MODELS.OWL_ALPHA },
        ]
    },

    // === 🎨 CSS & Boilerplate ===
    CSS: {
        name: 'CSS & Boilerplate',
        chain: [
            { id: MODELS.GEMMA_4_31B },
            { id: MODELS.GEMINI_3_5_FLASH },
            { id: MODELS.QWEN3_CODER },
            { id: MODELS.LLAMA_3_3_70B },
            { id: MODELS.GPT_OSS_20B },
            { id: MODELS.OWL_ALPHA },
        ]
    },

    // === 📄 OCR & Document ===
    OCR: {
        name: 'OCR & Document Intelligence',
        chain: [
            { id: MODELS.GEMINI_3_5_FLASH },
            { id: MODELS.GEMINI_3_FLASH },
            { id: MODELS.NEMOTRON_NANO_VL },
            { id: MODELS.LLAMA_4_MAVERICK },
        ]
    },
};

// ============================================================
// COMMAND → TASK MAPPING
// ============================================================
export const COMMAND_TASK_MAP = {
    'code': 'CODE',
    'debug': 'DEBUG',
    'explain': 'BACKEND',
    'summary': 'GENERAL',
    'search': 'GENERAL',
    'ask': 'LIGHT',
    'ai': 'LIGHT',
    'tanya': 'LIGHT',
    'ocr': 'OCR',
    'css': 'CSS',
    'tech': 'TECH',
    'project': 'PROJECT',
};
