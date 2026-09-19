import fs from 'fs';
import path from 'path';
import { db } from './firebaseService.js';
import { notificationService } from './notificationService.js';
import { settings } from '../config/settings.js';
import { log } from '../utils/logger.js';

const COLLECTION = 'ig_follow_snapshots';

let checkInProgress = false;

const sessionReady = () => true; // Always ready since we use local files

const getLocalFollowers = () => {
    try {
        const filePath = path.join(process.cwd(), 'instagram-aruthtale/connections/followers_and_following/followers_1.json');
        if (!fs.existsSync(filePath)) return [];
        const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return data.map(item => {
            if (item.string_list_data && item.string_list_data[0] && item.string_list_data[0].value) {
                return item.string_list_data[0].value.toLowerCase();
            }
            return '';
        }).filter(Boolean).sort();
    } catch (err) {
        log.error('Error reading local followers JSON', err);
        return [];
    }
};

const getLocalFollowing = () => {
    try {
        const filePath = path.join(process.cwd(), 'instagram-aruthtale/connections/followers_and_following/following.json');
        if (!fs.existsSync(filePath)) return [];
        const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return data.relationships_following.map(item => {
            return item.title ? item.title.toLowerCase() : '';
        }).filter(Boolean).sort();
    } catch (err) {
        log.error('Error reading local following JSON', err);
        return [];
    }
};

const computeDiff = (previous, current) => {
    const prevFollowers = new Set(previous?.followers || []);
    const currFollowers = new Set(current.followers);
    const currFollowing = new Set(current.following);

    const unfollowedYou = [...prevFollowers].filter((u) => !currFollowers.has(u));
    const newFollowers = [...currFollowers].filter((u) => !prevFollowers.has(u));
    const stillFollowingThem = unfollowedYou.filter((u) => currFollowing.has(u));
    const nonFollowBack = [...currFollowing].filter((u) => !currFollowers.has(u));

    return { unfollowedYou, stillFollowingThem, newFollowers, nonFollowBack };
};

const loadSnapshot = async (username) => {
    const doc = await db.collection(COLLECTION).doc(username).get();
    return doc.exists ? doc.data() : null;
};

const saveSnapshot = async (username, snapshot) => {
    await db.collection(COLLECTION).doc(username).set(snapshot, { merge: true });
};

const formatUserList = (users, limit = 15) => {
    if (!users.length) return '_Tidak ada_';
    const shown = users.slice(0, limit).map((u) => `@${u}`).join('\n');
    const extra = users.length > limit ? `\n_...dan ${users.length - limit} lainnya_` : '';
    return shown + extra;
};

export const igFollowService = {
    sessionReady,

    /**
     * Fetch followers + following, diff with last snapshot, optionally notify.
     */
    runCheck: async ({ notify = false } = {}) => {
        if (checkInProgress) {
            return { skipped: true, reason: 'Check sedang berjalan' };
        }

        if (!settings.igUsername) {
            throw new Error('IG_USERNAME belum di-set di .env');
        }

        checkInProgress = true;

        try {
            log.info(`[IG Follow] Fetching lists from local JSON for @${settings.igUsername}...`);

            const followers = getLocalFollowers();
            const following = getLocalFollowing();

            const current = { followers, following };
            const previous = await loadSnapshot(settings.igUsername);
            const diff = previous ? computeDiff(previous, current) : {
                unfollowedYou: [],
                stillFollowingThem: [],
                newFollowers: [],
                nonFollowBack: computeDiff({ followers: [] }, current).nonFollowBack,
            };

            const snapshot = {
                followers,
                following,
                follower_count: followers.length,
                following_count: following.length,
                updated_at: new Date().toISOString(),
                last_diff: diff,
            };

            await saveSnapshot(settings.igUsername, snapshot);

            const hasChanges = diff.stillFollowingThem.length > 0 || diff.newFollowers.length > 0;

            if (notify && hasChanges && previous) {
                const lines = [
                    '🔔 *IG Follow Update (Local)*',
                    '',
                    `👤 @${settings.igUsername}`,
                    `📊 ${followers.length} followers · ${following.length} following`,
                ];

                if (diff.stillFollowingThem.length) {
                    lines.push('', '❌ *Unfollow kamu (kamu masih follow):*', formatUserList(diff.stillFollowingThem));
                }
                if (diff.newFollowers.length) {
                    lines.push('', '✅ *Follower baru:*', formatUserList(diff.newFollowers));
                }

                await notificationService.notifyOwner('IG Follow Update', lines.slice(2).join('\n'), {
                    type: 'IG_FOLLOW',
                    username: settings.igUsername,
                });
            }

            return { snapshot, diff, isFirstRun: !previous, hasChanges };
        } finally {
            checkInProgress = false;
        }
    },

    buildReport: (result, mode = 'full') => {
        const { snapshot, diff, isFirstRun } = result;

        if (isFirstRun) {
            return (
                `📸 *IG Follow (Local) — Baseline*\n\n` +
                `👤 @${settings.igUsername}\n` +
                `📊 ${snapshot.follower_count} followers · ${snapshot.following_count} following\n` +
                `📝 ${diff.nonFollowBack.length} akun tidak follow-back\n\n` +
                `_Snapshot pertama tersimpan. Cek lagi nanti untuk deteksi unfollow._`
            );
        }

        if (mode === 'stats') {
            return (
                `📊 *IG Stats (Local) — @${settings.igUsername}*\n\n` +
                `Followers: ${snapshot.follower_count}\n` +
                `Following: ${snapshot.following_count}\n` +
                `Non follow-back: ${diff.nonFollowBack.length}\n` +
                `Unfollow sejak cek terakhir: ${diff.unfollowedYou.length}\n` +
                `Kamu masih follow: ${diff.stillFollowingThem.length}\n` +
                `Follower baru: ${diff.newFollowers.length}\n\n` +
                `_Update: ${new Date(snapshot.updated_at).toLocaleString('id-ID')}_`
            );
        }

        if (mode === 'unfollowers') {
            return (
                `❌ *Unfollow (kamu masih follow)* — @${settings.igUsername}\n\n` +
                `${formatUserList(diff.stillFollowingThem, 30)}\n\n` +
                `_Total: ${diff.stillFollowingThem.length} · Non follow-back: ${diff.nonFollowBack.length}_`
            );
        }

        return (
            `📸 *IG Follow Report (Local)*\n\n` +
            `👤 @${settings.igUsername}\n` +
            `📊 ${snapshot.follower_count} followers · ${snapshot.following_count} following\n\n` +
            `❌ Unfollow (kamu masih follow): ${diff.stillFollowingThem.length}\n` +
            `${formatUserList(diff.stillFollowingThem, 10)}\n\n` +
            `✅ Follower baru: ${diff.newFollowers.length}\n` +
            `${formatUserList(diff.newFollowers, 10)}\n\n` +
            `↩️ Non follow-back total: ${diff.nonFollowBack.length}`
        );
    },
};
