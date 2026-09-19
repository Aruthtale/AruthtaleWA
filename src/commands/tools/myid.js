export default async (sock, m, args) => {
    const remoteJid = m.key.remoteJid;
    const sender = m.key.participant || remoteJid;
    const cleanId = sender.replace('@s.whatsapp.net', '').replace('@lid', '');
    
    const response = `🆔 *WhatsApp ID Anda:*\n\n` +
                     `\`${cleanId}\`\n\n` +
                     `Silakan kirim nomor ini ke Owner untuk didaftarkan ke sistem.`;

    await sock.sendMessage(remoteJid, { text: response }, { quoted: m });
};
