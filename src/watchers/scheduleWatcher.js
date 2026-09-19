import { db } from '../services/firebaseService.js';
import { notificationService } from '../services/notificationService.js';
import { log } from '../utils/logger.js';

/**
 * scheduleWatcher
 * Monitors Firestore schedules and triggers FCM notifications when due.
 * This runs every minute and checks for tasks due in the current minute.
 */
export const startScheduleWatcher = (sock) => {
    log.system('Starting Schedule & FCM Trigger Watcher... ⏰');

    setInterval(async () => {
        try {
            const now = new Date();
            const currentMinute = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
            const nextMinute = new Date(currentMinute.getTime() + 60000);

            // Fetch reminders scheduled for the current minute
            const snapshot = await db.collection('reminders')
                .where('scheduled_time', '>=', currentMinute.toISOString())
                .where('scheduled_time', '<', nextMinute.toISOString())
                .where('notified', '==', false)
                .get();

            if (!snapshot.empty) {
                log.info(`[Schedule Watcher] Found ${snapshot.size} due reminders.`);

                for (const doc of snapshot.docs) {
                    const data = doc.data();
                    
                    // 1. Send FCM Notification to Flutter
                    await notificationService.sendPushNotification({
                        title: 'Arverz Productivity Reminder',
                        body: data.message,
                        data: {
                            type: 'REMINDER',
                            reminderId: doc.id
                        }
                    });

                    // 2. Also send WhatsApp message if sock is provided
                    if (sock) {
                        const ownerJid = data.remoteJid || `${process.env.OWNER_NUMBER}@s.whatsapp.net`;
                        await sock.sendMessage(ownerJid, { 
                            text: `⏰ *PENGINGAT PRODUKTIVITAS*\n\n${data.message}\n\n_Waktunya fokus!_` 
                        });
                    }

                    // 3. Mark as notified
                    await doc.ref.update({ notified: true });
                    log.success(`[Schedule Watcher] Notified for: ${data.message}`);
                }
            }
        } catch (error) {
            log.error('[Schedule Watcher] Error:', error.message);
        }
    }, 60000); // Check every 60 seconds
};
