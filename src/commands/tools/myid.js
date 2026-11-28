import { authService } from '../../services/authService.js';
import { settings } from '../../config/settings.js';

export const help = `🆔 *Bantuan !myid*

Menampilkan ID WhatsApp kamu (nomor telepon & LID) untuk didaftarkan ke sistem.

*Format:* \`!myid\`

Gunakan angka pada baris *Nomor* untuk mengisi \`AUTHORIZED_NUMBERS\` di \`.env\`.
Kalau nomor tidak muncul (WhatsApp hanya kirim LID), pakai baris *LID*.`;

/** Ambil nomor telepon (PN) dari key pesan, kalau ada */
const pickPn = (key) => {
    const candidates = [key.participantPn, key.senderPn, key.remoteJidAlt, key.participant, key.remoteJid];
    for (const jid of candidates) {
        if (jid && jid.endsWith('@s.whatsapp.net')) return jid.split('@')[0];
    }
    return null;
};

/** Ambil LID dari key pesan, kalau ada */
const pickLid = (key) => {
    const candidates = [key.participantLid, key.senderLid, key.participant, key.remoteJid];
    for (const jid of candidates) {
        if (jid && jid.endsWith('@lid')) return jid.split('@')[0];
    }
    return null;
};

export default async (sock, m, args) => {
    const remoteJid = m.key.remoteJid || '';
    const isGroup = remoteJid.endsWith('@g.us');
    const realSender = m.key.participant || remoteJid;      // sama seperti commandRouter
    const senderNumber = realSender.split('@')[0];          // yang dipakai untuk auth

    const pn = pickPn(m.key);
    const lid = pickLid(m.key);

    // Sama seperti commandRouter: WhatsApp bisa kirim LID atau nomor untuk orang yang sama
    const alts = [m.key.participantPn, m.key.senderPn, m.key.participantLid, m.key.senderLid, m.key.remoteJidAlt]
        .filter(Boolean)
        .map((jid) => String(jid).split('@')[0])
        .filter((n, i, arr) => n && n !== senderNumber && arr.indexOf(n) === i);

    const isOwner = senderNumber === settings.ownerNumber || alts.includes(settings.ownerNumber);
    let isAuth = false;
    try {
        isAuth = await authService.isAuthorized(senderNumber);
        if (!isAuth) {
            for (const alt of alts) {
                if (await authService.isAuthorized(alt)) { isAuth = true; break; }
            }
        }
    } catch { /* Firestore off / error → anggap false */ }

    const status = isOwner ? '👑 Owner' : (isAuth ? '✅ Authorized' : '❌ Belum terdaftar');

    const lines = [
        '🆔 *INFO ID WHATSAPP KAMU*',
        '',
        pn ? `📱 *Nomor:* \`${pn}\`` : '📱 *Nomor:* _(tidak dikirim WhatsApp, cuma LID)_',
        lid ? `🆔 *LID:* \`${lid}\`` : null,
        `🧾 *JID mentah:* \`${realSender}\``,
        isGroup ? `👥 *Chat:* Grup (\`${remoteJid}\`)` : '💬 *Chat:* Private',
        m.pushName ? `🙋 *Nama:* ${m.pushName}` : null,
        '',
        `🔐 *Status:* ${status}`,
        `⚙️ *ID yang dipakai bot untuk auth:* \`${senderNumber}\``,
        '',
        `Mau didaftarkan? Tambahkan *\`${senderNumber}\`* ke \`AUTHORIZED_NUMBERS\` di \`.env\` (pisahkan dengan koma) lalu restart bot.`,
        '_Bot menerima nomor telepon maupun LID, jadi salah satu bentuk ID di atas tetap cocok._'
    ].filter(Boolean);

    await sock.sendMessage(remoteJid, { text: lines.join('\n') }, { quoted: m });
};
