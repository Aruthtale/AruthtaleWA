import path from 'path';
import { db, firebaseAdmin as admin } from './firebaseService.js';
import { log } from '../utils/logger.js';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

// Hardcoded paths to 10 productivity skills (Optimized for speed/CPU)
const SKILLS_PATH_MAP = {
    'jadwal': '/home/zennrch/.agents/skills/schedule_manager/run.py',
    'pengingat': '/home/zennrch/.agents/skills/reminder_bot/run.py',
    'catatan': '/home/zennrch/.agents/skills/note_taker/run.py',
    'proyek': '/home/zennrch/.agents/skills/project_tracker/run.py',
    'tugas': '/home/zennrch/.agents/skills/task_master/run.py',
    'kalender': '/home/zennrch/.agents/skills/calendar_sync/run.py',
    'deadline': '/home/zennrch/.agents/skills/deadline_checker/run.py',
    'prioritas': '/home/zennrch/.agents/skills/priority_sorter/run.py',
    'summary': '/home/zennrch/.agents/skills/work_summarizer/run.py',
    'habits': '/home/zennrch/.agents/skills/habit_tracker/run.py'
};

/**
 * productivityService
 * Intercepts AI responses to save to Firebase and manages high-performance skill routing
 */
export const productivityService = {
    /**
     * Intercept AI response and determine if it needs to be synced with Firestore Bento Box
     */
    interceptAIResponse: async (remoteJid, messageText, aiResponse) => {
        const lowerText = messageText.toLowerCase();
        const productivityKeywords = ['catat', 'jadwal', 'proyek', 'project', 'deadline', 'ingatkan', 'tugas', 'todo', 'list'];

        if (productivityKeywords.some(kw => lowerText.includes(kw))) {
            log.info(`[Productivity Interceptor] Triggered for: "${messageText.substring(0, 30)}..."`);

            try {
                // Determine category
                let category = 'others';
                if (lowerText.includes('proyek') || lowerText.includes('project')) category = 'projects';
                else if (lowerText.includes('jadwal') || lowerText.includes('ingatkan')) category = 'schedules';
                else if (lowerText.includes('tugas') || lowerText.includes('todo')) category = 'tasks';

                // Save to Firestore for Flutter Bento Box visibility
                await db.collection('bento_sync').add({
                    raw_text: messageText,
                    ai_response: aiResponse,
                    category,
                    remoteJid,
                    status: 'new',
                    created_at: admin.firestore.FieldValue.serverTimestamp()
                });

                log.success('[Productivity Interceptor] Data synced to Firestore.');
            } catch (error) {
                log.error('[Productivity Interceptor] Sync Error:', error.message);
            }
        }
    },

    /**
     * Execute a specific productivity skill with zero-scanning (CPU optimized)
     */
    runSkill: async (skillName, payload) => {
        const skillPath = SKILLS_PATH_MAP[skillName.toLowerCase()];
        
        if (!skillPath) {
            log.warn(`[Skill Router] Skill "${skillName}" not found in static map.`);
            return { error: 'Skill not found' };
        }

        try {
            log.info(`[Skill Router] Executing ${skillName} at ${skillPath}`);
            const { stdout, stderr } = await execAsync(`python3 ${skillPath} '${JSON.stringify(payload)}'`);
            
            if (stderr) log.error(`[Skill Router] ${skillName} stderr:`, stderr);
            
            return { result: stdout.trim(), error: null };
        } catch (error) {
            log.error(`[Skill Router] Execution error for ${skillName}:`, error.message);
            return { error: error.message };
        }
    }
};
