import { exec } from 'child_process';
import { log } from '../../utils/logger.js';

const execAsync = (cmd) => new Promise((resolve, reject) => {
    exec(cmd, { timeout: 10000 }, (err, stdout, stderr) => {
        if (err) reject(err);
        else resolve(stdout);
    });
});

/**
 * Command: !sys apps
 * Menampilkan daftar aplikasi yang sedang berjalan di desktop
 */
export default async (sock, m) => {
    const remoteJid = m.key.remoteJid;

    try {
        await sock.sendMessage(remoteJid, { text: '📱 *Mengambil daftar aplikasi...*' }, { quoted: m });

        // Ambil window list dari wmctrl (untuk X11/Wayland dengan XWayland)
        let output;
        try {
            output = await execAsync("wmctrl -l 2>/dev/null || xdotool search --onlyvisible --name '' getwindowname 2>/dev/null || true");
        } catch {
            output = '';
        }

        // Fallback: pakai ps untuk list GUI apps
        if (!output || output.trim().length === 0) {
            output = await execAsync(
                "ps -eo pid,comm --sort=-%mem | head -30"
            );

            // Filter apps yang terlihat seperti GUI/desktop apps
            const lines = output.trim().split('\n').slice(1); // skip header
            const apps = lines
                .map(line => {
                    const parts = line.trim().split(/\s+/);
                    const pid = parts[0];
                    const name = parts.slice(1).join(' ');
                    return { pid, name };
                })
                .filter(app => {
                    // Skip system/daemon processes, keep user-visible apps
                    const skip = ['systemd', 'kworker', 'migration', 'ksoftirqd',
                                  'watchdog', 'cpuhp', 'netns', 'rcu', 'kdevtmpfs',
                                  'writeback', 'bioset', 'crypto', 'kblockd',
                                  'ata', 'scsi', 'md', 'edac', 'devfreq',
                                  'kswapd', 'kcompactd', 'khugepaged', 'irq',
                                  'jbd2', 'ext4', 'btrfs', 'xfs', 'zfs',
                                  'dbus', 'polkit', 'udisks', 'colord',
                                  'rtkit', 'accounts-daemon', 'ModemManager',
                                  'NetworkManager', 'bluetooth', 'power-profiles',
                                  'upower', 'thermald', 'snapd', 'packagekit',
                                  'fwupd', 'boltd', 'switcheroo', 'wpa_supplicant',
                                  'avahi', 'cups', 'smartd', 'crond', 'atd'];
                    return !skip.some(s => app.name.toLowerCase().includes(s.toLowerCase()));
                })
                .slice(0, 20);

            if (apps.length === 0) {
                return await sock.sendMessage(remoteJid, {
                    text: '📱 *Aplikasi yang Berjalan*\n\n_Tidak ada aplikasi terdeteksi._'
                }, { quoted: m });
            }

            let msg = '📱 *Aplikasi yang Berjalan*\n\n';
            msg += apps.map((app, i) => {
                // Format nama app jadi lebih readable
                const displayName = app.name
                    .replace(/[^a-zA-Z0-9]/g, ' ')
                    .replace(/\b\w/g, c => c.toUpperCase())
                    .trim();
                return `${i + 1}. ${displayName} (PID: ${app.pid})`;
            }).join('\n');

            msg += `\n\n💡 *Tip:* Kirim \`!sys kill <nama>\` untuk menutup aplikasi.`;

            return await sock.sendMessage(remoteJid, { text: msg }, { quoted: m });
        }

        // Parse wmctrl output
        const lines = output.trim().split('\n').filter(l => l.trim());
        if (lines.length === 0) {
            return await sock.sendMessage(remoteJid, {
                text: '📱 *Aplikasi yang Berjalan*\n\n_Tidak ada window terdeteksi._'
            }, { quoted: m });
        }

        let msg = '📱 *Window yang Terbuka*\n\n';
        const windows = lines.map(line => {
            // wmctrl format: 0x01234567  0 hostname Window Title
            const parts = line.split(/\s+/);
            const title = parts.slice(3).join(' ');
            return title || '(untitled)';
        }).filter((t, i, arr) => arr.indexOf(t) === i); // deduplicate

        msg += windows.slice(0, 20).map((w, i) => `${i + 1}. ${w}`).join('\n');
        msg += `\n\n💡 *Tip:* Kirim \`!sys kill <nama>\` untuk menutup aplikasi.`;

        await sock.sendMessage(remoteJid, { text: msg }, { quoted: m });

    } catch (err) {
        log.error('Apps Command Error:', err.message);
        await sock.sendMessage(remoteJid, {
            text: `❌ *Gagal mengambil daftar aplikasi:* ${err.message}`
        }, { quoted: m });
    }
};
