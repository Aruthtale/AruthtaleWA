import 'dotenv/config';
import admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';
import { log } from '../utils/logger.js';

/**
 * Firebase / Firestore service
 * ---------------------------------------------------------------------------
 * Mode offline:
 *   FIREBASE_ENABLED=false  (default)
 *   -> Firestore TIDAK dihubungi sama sekali. `db` diganti "null firestore"
 *      yang chainable, jadi semua pemanggil (25+ file) tetap jalan tanpa
 *      error PERMISSION_DENIED dan tanpa nyoba konek ke network.
 *   -> insert() / select() langsung balik nilai kosong tanpa log error.
 *
 * Kenapa: project `arverzbot` mengembalikan CONSUMER_INVALID, jadi setiap
 * query gagal dan log jadi banjir. Nyalakan lagi kalau project-nya sudah
 * sehat: set FIREBASE_ENABLED=true di .env.
 * ---------------------------------------------------------------------------
 */
const ENABLED = String(process.env.FIREBASE_ENABLED ?? 'false').toLowerCase() === 'true';

/* -------------------------------------------------------------------------- */
/*  Null Firestore (no-op, chainable)                                          */
/* -------------------------------------------------------------------------- */

const NULL_ID = 'offline';

const makeSnapshot = (overrides = {}) => ({
    empty: true,
    size: 0,
    docs: [],
    exists: false,
    id: NULL_ID,
    ref: null,
    metadata: { hasPendingWrites: false, fromCache: true },
    data: () => undefined,
    get: () => undefined,
    forEach: () => {},
    docChanges: () => [],
    isEqual: () => false,
    ...overrides
});

const createNullFirestore = () => {
    const snapshot = makeSnapshot();

    // Target berupa function supaya proxy-nya bisa dipanggil: db.collection('x')
    const node = function nullFirestoreNode() {};
    let proxy;

    const handler = {
        get(_t, prop) {
            switch (prop) {
                // Jangan dianggap thenable, biar `await` langsung selesai
                case 'then':
                case 'catch':
                case 'finally':
                    return undefined;

                case 'get':
                    return () => Promise.resolve(snapshot);
                case 'onSnapshot':
                    // Tidak pernah fire; cukup balikin unsubscribe
                    return () => () => {};
                case 'set':
                case 'update':
                case 'delete':
                case 'commit':
                case 'create':
                case 'settings':
                case 'terminate':
                    return () => Promise.resolve();
                case 'add':
                    return () => Promise.resolve({ id: NULL_ID });
                case 'doc':
                    return () => proxy;
                case 'batch':
                    return () => proxy;
                case 'runTransaction':
                    return () => Promise.resolve(undefined);
                case 'getAll':
                    return () => Promise.resolve([]);

                // Properti data
                case 'docs':
                    return [];
                case 'size':
                    return 0;
                case 'empty':
                    return true;
                case 'exists':
                    return false;
                case 'id':
                    return NULL_ID;
                case 'data':
                    return () => undefined;
                case 'docChanges':
                case 'forEach':
                    return () => {};
                case 'isEqual':
                    return () => false;
                case 'ref':
                    return proxy;

                // Symbol / inspect / __proto__ dsb -> biarkan JS handle sendiri
                default:
                    if (typeof prop === 'symbol') return undefined;
                    if (prop === '__isNullFirestore') return true;
                    if (prop === 'toJSON') return () => ({});
                    // Sisanya chainable: where, orderBy, limit, startAt,
                    // collection, withConverter, offset, endAt, select, ...
                    return proxy;
            }
        },
        apply() {
            return proxy;
        },
        construct() {
            return proxy;
        }
    };

    proxy = new Proxy(node, handler);
    return proxy;
};

const createNullAdmin = () => {
    const nullDb = createNullFirestore();
    const firestoreFn = () => nullDb;
    firestoreFn.FieldValue = {
        serverTimestamp: () => null,
        arrayUnion: (v) => v,
        arrayRemove: (v) => v,
        increment: (n) => n,
        delete: () => null
    };
    firestoreFn.Timestamp = {
        now: () => new Date(),
        fromDate: (d) => d,
        fromMillis: (ms) => new Date(ms)
    };

    return {
        firestore: firestoreFn,
        messaging: () => ({
            send: async () => 'offline',
            sendMulticast: async () => ({ successCount: 0, failureCount: 0, responses: [] }),
            sendEachForMulticast: async () => ({ successCount: 0, failureCount: 0, responses: [] })
        }),
        auth: () => ({
            verifyIdToken: async () => { throw new Error('Firebase disabled (offline mode)'); }
        })
    };
};

/* -------------------------------------------------------------------------- */
/*  Init                                                                       */
/* -------------------------------------------------------------------------- */

let db;
let firebaseAdmin;
let mode = 'offline';

if (ENABLED) {
    try {
        const serviceAccountPath = path.resolve('config/credentials/service-account.json');
        const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));

        if (admin.apps.length === 0) {
            admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
        }

        db = admin.firestore();
        firebaseAdmin = admin;
        mode = 'online';
        log.system('🔥 Firestore: ONLINE (FIREBASE_ENABLED=true)');
    } catch (error) {
        log.error('Firebase init gagal, fallback ke mode OFFLINE:', error.message);
        db = createNullFirestore();
        firebaseAdmin = createNullAdmin();
        mode = 'offline';
    }
} else {
    db = createNullFirestore();
    firebaseAdmin = createNullAdmin();
    mode = 'offline';
    log.system('🔌 Firestore: OFFLINE (FIREBASE_ENABLED=false) — data cloud di-skip, log bersih');
}

export { db, firebaseAdmin, mode as firestoreMode };
export const isFirebaseEnabled = () => mode === 'online';

/* -------------------------------------------------------------------------- */
/*  Helper: mirror Supabase .from().insert()                                   */
/* -------------------------------------------------------------------------- */
export const insert = async (collectionName, data) => {
    if (mode !== 'online') return { error: null, skipped: true };

    try {
        const collection = db.collection(collectionName);
        if (Array.isArray(data)) {
            const batch = db.batch();
            data.forEach(item => {
                const docRef = collection.doc();
                batch.set(docRef, { ...item, created_at: admin.firestore.FieldValue.serverTimestamp() });
            });
            await batch.commit();
        } else {
            await collection.add({ ...data, created_at: admin.firestore.FieldValue.serverTimestamp() });
        }
        return { error: null };
    } catch (error) {
        log.error(`Firestore Insert Error [${collectionName}]:`, error.message);
        return { error };
    }
};

/* -------------------------------------------------------------------------- */
/*  Helper: mirror Supabase .from().select().eq()                              */
/* -------------------------------------------------------------------------- */
export const select = async (collectionName, filters = []) => {
    if (mode !== 'online') return { data: [], error: null, skipped: true };

    try {
        let query = db.collection(collectionName);
        filters.forEach(f => {
            query = query.where(f.col, f.op || '==', f.val);
        });
        const snapshot = await query.get();
        const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return { data, error: null };
    } catch (error) {
        log.error(`Firestore Select Error [${collectionName}]:`, error.message);
        return { data: null, error };
    }
};

export default {
    db,
    firebaseAdmin,
    insert,
    select,
    isFirebaseEnabled
};
