/**
 * Jalankan async mapper dengan batas konkurensi, hasil tetap urut sesuai input.
 * Dipakai untuk unduh banyak stiker paralel (Telegram/LINE) supaya tidak
 * menunggu satu-per-satu (40 stiker seri = ~87 detik, paralel 4 = ~25 detik).
 *
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} mapper
 * @returns {Promise<R[]>}
 */
export const mapLimit = async (items, limit, mapper) => {
    const results = new Array(items.length);
    let next = 0;

    const worker = async () => {
        while (true) {
            const i = next++;
            if (i >= items.length) return;
            try {
                results[i] = await mapper(items[i], i);
            } catch (err) {
                results[i] = { __error: err };
            }
        }
    };

    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
};
