import stikerCommand from './stiker.js';

export const help = `🎬 *!vsticker (alias)*

Sekarang sudah digabung ke \`!stiker\` — bot otomatis tahu itu video.
Perintah ini tetap jalan supaya kebiasaan lama tidak rusak, tapi hasilnya sama:
stiker bergerak.

*Contoh:* \`!vsticker https://www.tiktok.com/@user/video/123\``;

export default async (sock, m, args) => {
    // Paksa mode animasi
    return stikerCommand(sock, m, ['--anim', ...(args || [])]);
};
