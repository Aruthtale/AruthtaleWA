import fs from 'fs';
import path from 'path';
import { log } from '../utils/logger.js';
import { usageService } from './usageService.js';
import { firebaseRetentionService } from './firebaseRetentionService.js';

// Folder yang akan dibersihkan secara agresif (2 jam)
const TEMP_DIRS = ['temp', 'scratch', 'temp/downloads'];

export const cleanupService = {
    init: () => {
        log.system('Initializing Aggressive Auto-Cleanup Service (2-Hour Cycle)...');
        
        // Jalankan pembersihan pertama kali saat startup
        cleanupService.run();

        // Jadwalkan pembersihan file setiap 1 jam
        setInterval(() => {
            cleanupService.run();
        }, 60 * 60 * 1000); 

        // Jadwalkan pembersihan database setiap 24 jam
        setInterval(async () => {
            await firebaseRetentionService.cleanupOldData();
        }, 24 * 60 * 60 * 1000);
    },

    run: async () => {
        log.automation('Running hourly maintenance & cleanup...');
        
        // 1. Database Cleanup
        await usageService.cleanupUsageLog();
        
        // 2. File & Session Cleanup
        await cleanupService.processFileCleanup();
        await cleanupService.cleanSessionFiles();

        // 3. Audit Log Rotation
        const auditLogPath = path.resolve('logs/audit.json');
        if (fs.existsSync(auditLogPath)) {
            const stats = fs.statSync(auditLogPath);
            if (stats.size > 5 * 1024 * 1024) { // Jika lebih dari 5MB
                fs.writeFileSync(auditLogPath, ''); // Reset audit file
                log.success('Audit log rotated (exceeded 5MB).');
            }
        }
    },

    processFileCleanup: () => {
        let deletedCount = 0;
        const now = Date.now();
        const MAX_AGE = 2 * 60 * 60 * 1000; // 2 Jam

        TEMP_DIRS.forEach(dirName => {
            const dirPath = path.resolve(dirName);
            
            if (fs.existsSync(dirPath)) {
                try {
                    const files = fs.readdirSync(dirPath);
                    files.forEach(file => {
                        if (file === '.gitignore' || file === 'spotify_tokens.json') return;

                        const filePath = path.join(dirPath, file);
                        const stats = fs.statSync(filePath);

                        if (now - stats.mtimeMs > MAX_AGE) {
                            if (stats.isDirectory()) {
                                fs.rmSync(filePath, { recursive: true, force: true });
                            } else {
                                fs.unlinkSync(filePath);
                            }
                            deletedCount++;
                        }
                    });
                } catch (err) {
                    log.error(`Cleanup failed for ${dirName}:`, err.message);
                }
            }
        });

        if (deletedCount > 0) log.success(`Cleanup complete. Deleted ${deletedCount} expired temp files.`);
    },

    cleanSessionFiles: async () => {
        const sessionDir = path.resolve('session_v2');
        if (!fs.existsSync(sessionDir)) return;

        // Daftar file krusial yang TIDAK BOLEH dihapus sama sekali
        const protectedFiles = [
            'creds.json', 
            'app-state-sync-version-regular.json',
            'app-state-sync-version-regular_high.json',
            'app-state-sync-version-regular_low.json',
            'app-state-sync-version-critical_unblock_low.json'
        ];

        try {
            const files = fs.readdirSync(sessionDir);
            let sessionDeleted = 0;
            const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

            files.forEach(file => {
                // Jangan sentuh file proteksi atau file kunci sinkronisasi
                if (protectedFiles.includes(file) || file.startsWith('app-state-sync-key')) return;

                const filePath = path.join(sessionDir, file);
                const stats = fs.statSync(filePath);

                // Hanya hapus jika pre-key/session sudah lebih dari 7 hari
                if (Date.now() - stats.mtimeMs > SEVEN_DAYS) {
                    if (file.startsWith('pre-key-') || file.startsWith('session-')) {
                        fs.unlinkSync(filePath);
                        sessionDeleted++;
                    }
                }
            });

            if (sessionDeleted > 0) {
                log.success(`Session maintenance: Removed ${sessionDeleted} expired session files.`);
            }
        } catch (err) {
            log.error('Session cleanup failed:', err.message);
        }
    }
};