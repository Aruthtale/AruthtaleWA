import { authService } from '../../services/authService.js';
import { settings } from '../../config/settings.js';

export const help = `🆔 *Bantuan !myid*
Menampilkan ID WhatsApp kamu (nomor telepon & LID) untuk didaftarkan ke sistem.
*Format:* \`!myid\`
Gunakan angka pada baris *Nomor* untuk meminta owner menjalankan \`!auth add <nomor> <nama>\`.
Kalau nomor tidak muncul (WhatsApp hanya kirim LID), pakai baris *LID*.`;

/**
 * Ambil nomor telepon (PN) dari key pesan, kalau ada.
 * @param {object} key
 * @returns {string|null}
 */
const pickPn = (key) => {
    const candidates = [key.participantPn, key.senderPn, key.remoteJidAlt, key.participant, key.remoteJid];
    for (const jid of candidates) {
        if (jid && jid.endsWith('@s.whatsapp.net')) return jid.split('@')[0];
    }
    return null;
};

/**
 * Ambil LID dari key pesan, kalau ada.
 * @param {object} key
 * @returns {string|null}
 */
const pickLid = (key) => {
    const candidates = [key.participantLid, key.senderLid, key.participant, key.remoteJid];
    for (const jid of candidates) {
        if (jid && jid.endsWith('@lid')) return jid.split('@')[0];
    }
    return null;
};

/**
 * Tampilkan ID WhatsApp pengirim beserta status aksesnya.
 * @param {object} sock Socket WhatsApp aktif.
 * @param {object} m Pesan masuk.
 */
export default async (sock, m) => {
    const remoteJid = m.key.remoteJid || '';
    const isGroup = remoteJid.endsWith('@g.us');
    const realSender = m.key.participant || remoteJid;
    const senderNumber = realSender.split('@')[0];
    const pn = pickPn(m.key);
    const lid = pickLid(m.key);

    // Sama seperti commandRouter: WhatsApp bisa kirim LID atau nomor untuk orang yang sama.
    const alts = [m.key.participantPn, m.key.senderPn, m.key.participantLid, m.key.senderLid, m.key.remoteJidAlt]
        .filter(Boolean)
        .map((jid) => String(jid).split('@')[0])
        .filter((number, index, all) => number && number !== senderNumber && all.indexOf(number) === index);
    const isOwner = senderNumber === settings.ownerNumber || alts.includes(settings.ownerNumber);

    let isAuth = false;
    try {
        isAuth = await authService.isAuthorized(senderNumber);
        if (!isAuth) {
            for (const alt of alts) {
                if (await authService.isAuthorized(alt)) {
                    isAuth = true;
                    break;
                }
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
        isOwner || isAuth
            ? 'Kamu sudah punya akses.'
            : `Mau didaftarkan? Minta owner jalankan: \`!auth add ${senderNumber} <nama>\``,
        '_Bot menerima nomor telepon maupun LID, jadi salah satu bentuk ID di atas tetap cocok._'
    ].filter(Boolean);

    await sock.sendMessage(remoteJid, { text: lines.join('\n') }, { quoted: m });
};
