import { Collection, Db, MongoClient } from 'mongodb';

let cachedClient: MongoClient | null = null;
let cachedDb: Db | null = null;
let connectPromise: Promise<Db> | null = null;
let indexesEnsuredForDb: string | null = null;

export const USER_INDEX_DEFINITIONS = [
  {
    name: 'users_usernameLower_unique',
    key: { usernameLower: 1 } as const,
    options: {
      name: 'users_usernameLower_unique',
      unique: true,
      partialFilterExpression: {
        type: 'account',
        usernameLower: { $type: 'string' },
      },
    },
  },
  {
    name: 'users_lastSeenAt',
    key: { lastSeenAt: -1 } as const,
    options: {
      name: 'users_lastSeenAt',
    },
  },
  {
    name: 'users_guestExpiresAt_ttl',
    key: { guestExpiresAt: 1 } as const,
    options: {
      name: 'users_guestExpiresAt_ttl',
      expireAfterSeconds: 0,
      partialFilterExpression: {
        type: 'guest',
        guestExpiresAt: { $type: 'date' },
      },
    },
  },
] as const;

export const ROOM_INDEX_DEFINITIONS = [
  {
    name: 'rooms_code_unique',
    key: { code: 1 } as const,
    options: {
      name: 'rooms_code_unique',
      unique: true,
    },
  },
  {
    name: 'rooms_participants_userId_status',
    key: { 'participants.userId': 1, status: 1 } as const,
    options: {
      name: 'rooms_participants_userId_status',
    },
  },
  {
    name: 'rooms_status_updatedAt',
    key: { status: 1, updatedAt: 1 } as const,
    options: {
      name: 'rooms_status_updatedAt',
    },
  },
  {
    name: 'rooms_expiresAt_ttl',
    key: { expiresAt: 1 } as const,
    options: {
      name: 'rooms_expiresAt_ttl',
      expireAfterSeconds: 0,
    },
  },
] as const;

export function getConfiguredMongoDbName(): string {
  const raw = process.env.MONGODB_DB?.trim();
  return raw || 'bidxi_dev';
}

export function assertSafeTestDatabase(dbName = getConfiguredMongoDbName()): void {
  if (dbName.trim().toLowerCase() === 'bidxio') {
    throw new Error('SAFETY GUARD: Refusing to run automated tests against production database "bidxio". Use bidxi_dev instead.');
  }
}

export function isMongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim().length > 0);
}

export async function ensureUserIndexes(db: Db): Promise<string[]> {
  const users: Collection = db.collection('users');
  const createdOrVerified: string[] = [];

  for (const def of USER_INDEX_DEFINITIONS) {
    await users.createIndex(def.key, def.options as any);
    createdOrVerified.push(def.name);
  }

  return createdOrVerified;
}

export async function ensureRoomIndexes(db: Db): Promise<string[]> {
  const rooms: Collection = db.collection('rooms');
  const createdOrVerified: string[] = [];

  for (const def of ROOM_INDEX_DEFINITIONS) {
    await rooms.createIndex(def.key, def.options as any);
    createdOrVerified.push(def.name);
  }

  return createdOrVerified;
}

export async function ensureAllIndexes(db: Db): Promise<{ users: string[]; rooms: string[] }> {
  const [users, rooms] = await Promise.all([ensureUserIndexes(db), ensureRoomIndexes(db)]);
  if (indexesEnsuredForDb !== db.databaseName) {
    indexesEnsuredForDb = db.databaseName;
    console.log(`[MONGODB] Verified/created indexes on "${db.databaseName}.users": ${users.join(', ')}`);
    console.log(`[MONGODB] Verified/created indexes on "${db.databaseName}.rooms": ${rooms.join(', ')}`);
  }
  return { users, rooms };
}

export async function getMongoDb(): Promise<Db> {
  if (cachedDb) {
    return cachedDb;
  }

  if (connectPromise) {
    return connectPromise;
  }

  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error('MONGODB_URI is not configured');
  }

  const dbName = getConfiguredMongoDbName();

  connectPromise = (async () => {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 5000,
    });
    await client.connect();
    const db = client.db(dbName);
    await db.command({ ping: 1 });
    await ensureAllIndexes(db);
    cachedClient = client;
    cachedDb = db;
    console.log(`[MONGODB] Connected shared pool to database "${dbName}"`);
    return db;
  })();

  try {
    return await connectPromise;
  } catch (err) {
    connectPromise = null;
    throw err;
  }
}

export async function closeMongoPool(): Promise<void> {
  connectPromise = null;
  cachedDb = null;
  indexesEnsuredForDb = null;
  if (cachedClient) {
    const client = cachedClient;
    cachedClient = null;
    await client.close();
  }
}
