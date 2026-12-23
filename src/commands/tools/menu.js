/**
 * Menu statis untuk fitur yang masih dipakai. Sengaja ringan: tanpa Firestore atau gambar.
 */
export default async (sock, m) => {
    const text =
        `╭───⊷ *ARVERZ MENU*\n` +
        `│\n` +
        `│ 🏷️ *STICKER*\n` +
        `│  • !stiker — gambar/video → stiker\n` +
        `│  • !stiker <link> — Pinterest, IG, TikTok, video\n` +
        `│  • !stiker <pack LINE/Telegram> — seluruh pack\n` +
        `│    video dengan audio otomatis jadi stiker bersuara\n` +
        `│    (opsional: --anim / --static)\n` +
        `│\n` +
        `│ ✂️ *REMOVE BACKGROUND*\n` +
        `│  • !removebg — hapus background gambar\n` +
        `│\n` +
        `│ 📥 *DOWNLOADER*\n` +
        `│  • !dl <url> — video/audio (TikTok, IG, YT, X, Pinterest)\n` +
        `│  • !img <url> — foto dari slideshow/galeri\n` +
        `│  • !mp3 <url> — audio dari YouTube\n` +
        `│\n` +
        `│ 📹 *CCTV / ATCS*\n` +
        `│  • !cctv <kota> — daftar kamera\n` +
        `│  • !cctv <kota> <lokasi> — foto real-time\n` +
        `│    Bandung, Cianjur, Belitung · owner-only\n` +
        `│\n` +
        `│ 🔑 *AKSES*\n` +
        `│  • !myid — lihat nomor/ID WhatsApp kamu\n` +
        `│  • !auth add <nomor> — user terverifikasi · owner-only\n` +
        `╰───────────────\n`;

    await sock.sendMessage(m.key.remoteJid, { text }, { quoted: m });
};
