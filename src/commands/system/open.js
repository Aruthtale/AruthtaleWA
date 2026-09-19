import { exec } from 'child_process';
import { promisify } from 'util';
import { LINUX_ENV } from '../../utils/system.js';

const execAsync = promisify(exec);

export default async (sock, m, args) => {
    if (!args.length) {
        await sock.sendMessage(m.key.remoteJid, { 
            text: '🔗 *!sys open <url atau aplikasi>*\n\nContoh:\n• !sys open https://youtube.com\n• !sys open firefox\n• !sys open vscode' 
        }, { quoted: m });
        return;
    }

    const target = args.join(' ');
    const env = LINUX_ENV ? `DISPLAY=${LINUX_ENV.DISPLAY} DBUS_SESSION_BUS_ADDRESS=${LINUX_ENV.DBUS_SESSION_BUS_ADDRESS}` : '';

    try {
        // Cek apakah ini URL
        const isUrl = target.match(/^https?:\/\//i);
        
        let cmd;
        if (isUrl) {
            // Buka URL di browser default
            cmd = `${env} xdg-open "${target}"`;
        } else {
            // Coba launch aplikasi
            // Cek apakah command ada
            try {
                await execAsync(`which ${target.split(' ')[0]}`);
                cmd = `${env} nohup ${target} >/dev/null 2>&1 &`;
            } catch {
                // Coba dengan nama yang umum
                const commonApps = {
                    'youtube': 'xdg-open "https://youtube.com"',
                    'spotify': 'spotify',
                    'firefox': 'firefox',
                    'chrome': 'google-chrome',
                    'vscode': 'code',
                    'code': 'code',
                    'terminal': 'konsole',
                    'files': 'dolphin',
                    'file manager': 'dolphin',
                    'settings': 'systemsettings'
                };
                
                const appKey = target.toLowerCase();
                if (commonApps[appKey]) {
                    cmd = `${env} ${commonApps[appKey]}`;
                } else {
                    await sock.sendMessage(m.key.remoteJid, { 
                        text: `❌ Aplikasi "${target}" tidak ditemukan.` 
                    }, { quoted: m });
                    return;
                }
            }
        }

        await execAsync(cmd, { timeout: 5000 });
        
        const successMsg = isUrl 
            ? `✅ Membuka URL di browser: ${target}`
            : `✅ Menjalankan: ${target}`;
        
        await sock.sendMessage(m.key.remoteJid, { text: successMsg }, { quoted: m });
        
    } catch (e) {
        await sock.sendMessage(m.key.remoteJid, { 
            text: `❌ Gagal membuka: ${e.message}` 
        }, { quoted: m });
    }
};
