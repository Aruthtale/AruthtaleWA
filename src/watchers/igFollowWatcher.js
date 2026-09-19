import { igFollowService } from '../services/igFollowService.js';
import { settings } from '../config/settings.js';
import { log } from '../utils/logger.js';

export const startIgFollowWatcher = (sock) => {
    if (!settings.igWatchEnabled) {
        log.system('IG Follow Watcher disabled (IG_WATCH_ENABLED=false).');
        return;
    }

    if (!settings.igUsername) {
        log.warn('[IG Follow Watcher] IG_USERNAME not set — skipping.');
        return;
    }

    if (!igFollowService.sessionReady()) {
        log.warn('[IG Follow Watcher] Cookies missing — export ig_cookies.txt dari browser');
        return;
    }

    log.system(`Starting IG Follow Watcher (@${settings.igUsername}, every ${settings.igWatchInterval / 3600000}h)...`);

    const ownerJid = `${settings.ownerNumber}@s.whatsapp.net`;

    const tick = async () => {
        try {
            const result = await igFollowService.runCheck({ notify: true });

            if (result.skipped) return;

            if (result.hasChanges && sock) {
                const text = igFollowService.buildReport(result, 'unfollowers');
                await sock.sendMessage(ownerJid, { text: `🔔 *IG Follow Alert*\n\n${text}` });
            }

            log.info(`[IG Follow Watcher] Check done. Changes: ${result.hasChanges}`);
        } catch (err) {
            log.error('[IG Follow Watcher]', err.message);
        }
    };

    // First run after 2 minutes (avoid startup pile-up)
    setTimeout(tick, 120000);
    setInterval(tick, settings.igWatchInterval);
};
