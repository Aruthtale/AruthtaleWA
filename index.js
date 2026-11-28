import { connectToWhatsApp } from './src/services/whatsapp.js';
import { log } from './src/utils/logger.js';

/**
 * Start Arverz: satu koneksi WhatsApp untuk command yang masih dipakai.
 */
const start = async () => {
    try {
        log.system('Initializing Arverz...');
        await connectToWhatsApp();
        log.success('Arverz is running.');
    } catch (error) {
        log.error('Fatal Initialization Error:', error.message);
        process.exit(1);
    }
};

process.on('uncaughtException', (error) => {
    log.error('Uncaught Exception:', error.message);
});

process.on('unhandledRejection', (reason) => {
    log.error('Unhandled Rejection:', reason?.message || String(reason));
});

start();
