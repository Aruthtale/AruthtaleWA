import stikerCommand from './stiker.js';

export const help = `📦 *!linesticker (alias)*

Sekarang sudah digabung ke \`!stiker\` — cukup kirim link pack LINE-nya dan bot
otomatis mengambil seluruh pack (stiker animasi LINE tetap bergerak).

*Contoh:* \`!stiker https://store.line.me/stickershop/product/3313/en\``;

export default async (sock, m, args) => {
    const url = (args || []).find(a => /https?:\/\//i.test(a));
    if (!url) {
        return sock.sendMessage(m.key.remoteJid, {
            text: '❌ Mana link pack LINE-nya?\nContoh: `!stiker https://store.line.me/stickershop/product/3313/en`'
        }, { quoted: m });
    }
    return stikerCommand(sock, m, ['--line', url]);
};
