import admin from 'firebase-admin';
import { log } from '../utils/logger.js';
import { settings } from '../config/settings.js';

/**
 * notificationService
 * Handles sending push notifications via Firebase Cloud Messaging (FCM)
 */
export const notificationService = {
    /**
     * Send push notification to a specific device token or topic
     * @param {Object} options 
     * @param {string} options.title - Notification title
     * @param {string} options.body - Notification body
     * @param {string} [options.token] - FCM device token
     * @param {string} [options.topic] - FCM topic
     * @param {Object} [options.data] - Additional data payload
     */
    sendPushNotification: async ({ title, body, token, topic, data = {} }) => {
        try {
            const message = {
                notification: {
                    title,
                    body
                },
                data: {
                    ...data,
                    click_action: 'FLUTTER_NOTIFICATION_CLICK'
                }
            };

            if (token) {
                message.token = token;
            } else if (topic) {
                message.topic = topic;
            } else {
                // Default to 'all_devices' topic if neither token nor topic is provided
                message.topic = 'all_devices';
            }

            const response = await admin.messaging().send(message);
            log.success(`Notification sent successfully: ${response}`);
            return response;
        } catch (error) {
            log.error('Error sending push notification:', error.message);
            return null;
        }
    },

    /**
     * Helper to notify owner about system events
     */
    notifyOwner: async (title, body, data = {}) => {
        return await notificationService.sendPushNotification({
            title,
            body,
            topic: `owner_${settings.ownerNumber}`,
            data
        });
    }
};
