import { cctvService } from '../../services/cctvService.js';
import { cctvAgent } from '../../ai/cctvAgent.js';
import { log } from '../../utils/logger.js';
import fs from 'fs';

export const help = `📹 *Bantuan !cctv (Owner Only)*

Pantau kondisi lalu lintas Indonesia secara real-time via AI Web Scraping.

*Cara Penggunaan:*
1. \`!cctv <kota>\` - Meminta AI mencari lokasi/jalan mana saja di kota tersebut yang memiliki CCTV/ATCS publik.
2. \`!cctv <kota> <lokasi>\` - Meminta AI mengekstrak langsung siaran CCTV untuk lokasi tersebut.

*Contoh:*
- \`!cctv surabaya\` (Mencari list lokasi CCTV di Surabaya)
- \`!cctv surabaya ketintang\` (Melihat CCTV di Ketintang, Surabaya)

_Catatan: Karena mengandalkan AI & Web Scraping secara live, proses ini memakan waktu 10-15 detik._`;

export default async (sock, m, args) => {
    const remoteJid = m.key.remoteJid;
    const isOwner = m.isOwner;

    // Security Gate: Owner Only
    if (!isOwner) {
        return await sock.sendMessage(remoteJid, { 
            text: '❌ Fitur ini bersifat sensitif dan hanya dapat diakses oleh *Owner*.' 
        }, { quoted: m });
    }

    if (args.length === 0 || args[0].toLowerCase() === 'list' || args[0].toLowerCase() === 'cari') {
        return await sock.sendMessage(remoteJid, { text: help }, { quoted: m });
    }

    try {
        const kota = args[0].toLowerCase();

        // 1. If only city name is provided, search available locations
        if (args.length === 1) {
            await sock.sendMessage(remoteJid, { text: `⏳ *AI sedang mencari data lokasi CCTV/ATCS yang tersedia di ${kota}...*` }, { quoted: m });
            
            const locations = await cctvAgent.findAvailableLocations(kota);
            
            if (!locations || locations.length === 0) {
                return await sock.sendMessage(remoteJid, { 
                    text: `❌ AI gagal menemukan data lokasi CCTV untuk *${kota}* di internet. Situs ATCS mungkin sedang down atau diproteksi.` 
                }, { quoted: m });
            }

            let msg = `📍 *Daftar CCTV Terdeteksi di ${kota}* \n\n`;
            locations.forEach((l, i) => msg += `${i + 1}. ${l}\n`);
            msg += `\n_Gunakan \`!cctv ${kota} <lokasi>\` untuk melihat._`;

            return await sock.sendMessage(remoteJid, { text: msg }, { quoted: m });
        }

        // 2. If city and location are provided, find specific URL
        const lokasi = args.slice(1).join(' ').toLowerCase();

        await sock.sendMessage(remoteJid, { text: `⏳ *AI sedang menelusuri web untuk mencari link CCTV ${lokasi} (${kota})...*` }, { quoted: m });
        
        const cctvUrl = await cctvAgent.findCctvUrl(kota, lokasi);
        
        if (!cctvUrl) {
            // Provide recommendations if not found
            await sock.sendMessage(remoteJid, { text: `⚠️ AI gagal menemukan link CCTV untuk *${lokasi}*. Sedang memuat rekomendasi lokasi lain...` }, { quoted: m });
            const locations = await cctvAgent.findAvailableLocations(kota);
            
            let availableMsg = `❌ *${lokasi}* tidak ditemukan atau tidak tersedia secara publik.\n\n💡 *CCTV yang mungkin bisa diakses di ${kota}:*\n`;
            if (locations && locations.length > 0) {
                locations.slice(0, 10).forEach((l, i) => availableMsg += `${i + 1}. ${l}\n`);
                availableMsg += `\n_Gunakan \`!cctv ${kota} <lokasi>\` untuk mencoba lagi._`;
            } else {
                availableMsg += `\n_Tidak ada data kamera ATCS publik yang terdeteksi untuk kota ini._`;
            }
            return await sock.sendMessage(remoteJid, { text: availableMsg }, { quoted: m });
        }

        // 3. Capture Frame
        await sock.sendMessage(remoteJid, { text: `⏳ *Link ditemukan! Sedang mengambil gambar (Snapshot)...*` }, { quoted: m });
        
        try {
            const imagePath = await cctvService.captureFrame(cctvUrl);
            await sock.sendMessage(remoteJid, { 
                image: fs.readFileSync(imagePath),
                caption: `✅ *CCTV: ${lokasi} (${kota})*\n\n✨ _Data ditarik secara real-time oleh AI._\n\n_Waktu: ${new Date().toLocaleString('id-ID')}_`
            }, { quoted: m });

            if (fs.existsSync(imagePath)) fs.unlinkSync(imagePath);
        } catch (captureError) {
            log.error('Capture Error:', captureError.message);
            const isPortalError = captureError.message.includes('portal umum') || captureError.message.includes('OFFLINE_404');
            
            if (isPortalError) {
                // Show list of specific locations instead
                const locations = await cctvAgent.findAvailableLocations(kota);
                let msg = `⚠️ *Tidak bisa mengakses stream untuk "${lokasi}".*\n\n`;
                msg += `💡 *Coba salah satu nama kamera spesifik di bawah ini:*\n`;
                if (locations && locations.length > 0) {
                    locations.slice(0, 10).forEach((l, i) => msg += `${i + 1}. ${l}\n`);
                    msg += `\n_Gunakan \`!cctv ${kota} <nama kamera>\` untuk mencoba._`;
                } else {
                    msg += `_Tidak ada data kamera tersedia._`;
                }
                return await sock.sendMessage(remoteJid, { text: msg }, { quoted: m });
            }
            
            return await sock.sendMessage(remoteJid, { 
                text: `❌ AI berhasil menemukan link, namun server CCTV (Dishub/ATCS) menolak koneksi atau sedang offline saat pengambilan gambar.\n\n_URL: ${cctvUrl}_` 
            }, { quoted: m });
        }

    } catch (error) {
        log.error('CCTV Command Error:', error);
        await sock.sendMessage(remoteJid, { text: `❌ Error: ${error.message}` }, { quoted: m });
    }
};
