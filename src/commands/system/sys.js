import volume from './volume.js';
import lock from './lock.js';
import suspend from './suspend.js';
import screenshot from './screenshot.js';
import bright from './bright.js';
import monitor from './monitor.js';
import dashboard from './dashboard.js';
import killProcess from './kill.js';
import openCmd from './open.js';
import appsCmd from './apps.js';

export default async (sock, m, args) => {
    const subCommand = args[0]?.toLowerCase();
    const subArgs = args.slice(1);

    switch (subCommand) {
        case 'vol':
        case 'volume':
            return await volume(sock, m, subArgs);
        case 'lock':
            return await lock(sock, m, subArgs);
        case 'ss':
        case 'scr':
        case 'screenshot':
            return await screenshot(sock, m, subArgs);
        case 'bright':
            return await bright(sock, m, subArgs);
        case 'sleep':
        case 'suspend':
            return await suspend(sock, m, subArgs);
        case 'monitor':
            return await monitor(sock, m, subArgs);
        case 'dashboard':
            return await dashboard(sock, m, subArgs);
        case 'kill':
        case 'pkill':
            return await killProcess(sock, m, subArgs);
        case 'open':
        case 'launch':
        case 'buka':
            return await openCmd(sock, m, subArgs);
        case 'apps':
        case 'app':
        case 'aplikasi':
        case 'running':
            return await appsCmd(sock, m, subArgs);
        default:
            const text = `🛠️ *PC CONTROL CENTER*\n\n` +
                         `• *!sys vol <n>* : Atur volume (0-100)\n` +
                         `• *!sys ss* : Ambil screenshot\n` +
                         `• *!sys lock* : Kunci layar\n` +
                         `• *!sys bright <n>* : Atur kecerahan\n` +
                         `• *!sys sleep* : Mode suspend\n` +
                         `• *!sys monitor* : Status hardware\n` +
                         `• *!sys dashboard* : System dashboard\n` +
                         `• *!sys kill <app>* : Matikan proses\n` +
                         `• *!sys open <url/app>* : Buka URL atau aplikasi\n` +
                         `• *!sys apps* : Lihat aplikasi yang berjalan`;
            await sock.sendMessage(m.key.remoteJid, { text }, { quoted: m });
    }
};
