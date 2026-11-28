/**
 * Menu (minimal / fokus)
 * Sementara hanya menampilkan fitur yang aktif dipakai.
 * Fitur lain yang belum dipakai didokumentasikan di docs/TODO-MENU.md
 *
 * Catatan: sengaja TIDAK memanggil authService (Firestore) dan TIDAK
 * mengirim gambar, supaya menu tetap cepat & tidak memicu error
 * PERMISSION_DENIED selama project Firebase masih mati.
 */
export default async (sock, m) => {
    const remoteJid = m.key.remoteJid;

    const menuText =
        `╭───⊷ *ARVERZ MENU*\n` +
        `│\n` +
        `│ 🏷️ *STICKER* — satu perintah, otomatis\n` +
        `│  • !stiker — balas/kirim gambar atau video\n` +
        `│  • !stiker <link> — Pinterest, IG, TikTok, video\n` +
        `│  • !stiker <link pack LINE / Telegram> — seluruh pack\n` +
        `│    (opsional: --anim / --static)\n` +
        `│\n` +
        `│ ✂️ *REMOVE BACKGROUND*\n` +
        `│  • !removebg — hapus background gambar\n` +
        `│\n` +
        `│ 📥 *DOWNLOADER*\n` +
        `│  • !dl <url> — video/audio (TikTok, IG, YT, X, Pinterest)\n` +
        `│  • !img <url> — ambil foto dari slideshow/galeri\n` +
        `│\n` +
        `│ 📹 *CCTV / ATCS*\n` +
        `│  • !cctv <kota> — daftar kamera\n` +
        `│  • !cctv <kota> <lokasi> — foto real-time\n` +
        `│    Bandung, Cianjur, Belitung · owner-only\n` +
        `│\n` +
        `│ 📋 *LANJUTAN (TODO)*\n` +
        `│  • [ ] commit + push 16 file (belum)\n` +
        `│  • [ ] 9Router mati → kota lain belum bisa\n` +
        `│  • [ ] CCTV Belitung: 12 kamera mati (server)\n` +
        `│  • [ ] 58 command lain belum masuk menu\n` +
        `│    (detail: docs/TODO-MENU.md)\n` +
        `╰───────────────\n\n` +
        `_v7.2.2 • + todo_\n`;

    await sock.sendMessage(remoteJid, { text: menuText }, { quoted: m });
};
