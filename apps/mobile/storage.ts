import { openDatabaseAsync } from 'expo-sqlite';
import { File, Paths } from 'expo-file-system';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import type { Delivery, Label, Receipt, Route } from '@dispatch/contracts';

export type QueuedDelivery = { event: Delivery; uri?: string; error?: string };
export type LocalDraft = { label: Label; photoRequired: boolean };

export async function openStorage(base: string, token: string) {
  const scope = await digestStringAsync(CryptoDigestAlgorithm.SHA256, base + '\n' + token);
  const db = await openDatabaseAsync('dispatch-' + scope + '.db');
  const photoFile = (eventId: string) => new File(Paths.document, scope + '-' + eventId + '.jpg');
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS route (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, parcel TEXT UNIQUE NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS drafts (tracking TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY);
  `);
  function readJob(row: { value: string }): QueuedDelivery {
    const job: QueuedDelivery = JSON.parse(row.value);
    // Resolve against the current app container after a system or app update.
    return { ...job, uri: job.uri ? photoFile(job.event.id).uri : undefined };
  }
  const retained = await db.getAllAsync<{ value: string }>('SELECT value FROM outbox');
  const photoUris = new Set(retained.map(row => readJob(row).uri));
  for (const entry of Paths.document.list()) {
    if (entry instanceof File && entry.name.startsWith(scope + '-') && !photoUris.has(entry.uri)) entry.delete();
  }
  return {
    async route(): Promise<Route | undefined> {
      const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM route WHERE id=1');
      return row ? JSON.parse(row.value) : undefined;
    },
    async saveRoute(route: Route) {
      await db.runAsync(`
        INSERT INTO route VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value
        WHERE json_extract(excluded.value, '$.revision') >= json_extract(route.value, '$.revision')
      `, JSON.stringify(route));
    },
    async queued(): Promise<QueuedDelivery[]> {
      const rows = await db.getAllAsync<{ value: string }>('SELECT value FROM outbox ORDER BY rowid');
      return rows.map(readJob);
    },
    async countReceipts() {
      return (await db.getFirstAsync<{ count: number }>('SELECT count(*) AS count FROM receipts'))?.count ?? 0;
    },
    async enqueue(event: Delivery, picture?: string) {
      const destination = picture ? photoFile(event.id) : undefined;
      if (picture && destination) new File(picture).copy(destination);
      const job = { event, uri: destination?.uri };
      try {
        await db.runAsync('INSERT INTO outbox VALUES (?, ?, ?)', event.id, event.parcelId, JSON.stringify(job));
      } catch (error) {
        if (destination?.exists) destination.delete();
        throw error;
      }
    },
    async markError(job: QueuedDelivery, error: string) {
      await db.runAsync('UPDATE outbox SET value=? WHERE id=?', JSON.stringify({ ...job, error }), job.event.id);
    },
    async acknowledge(job: QueuedDelivery, receipt: Receipt) {
      await db.withExclusiveTransactionAsync(async tx => {
        const row = await tx.getFirstAsync<{ value: string }>('SELECT value FROM route WHERE id=1');
        if (row) {
          const route: Route = JSON.parse(row.value);
          if (route.revision < receipt.revision) {
            const parcel = route.stops.flatMap(stop => stop.parcels).find(item => item.id === job.event.parcelId);
            if (parcel && parcel.status !== 'delivered') {
              parcel.status = receipt.parcelStatus ?? job.event.status;
              parcel.proof = receipt.parcelProof ?? !!job.uri;
              await tx.runAsync('UPDATE route SET value=? WHERE id=1', JSON.stringify(route));
            }
          }
        }
        await tx.runAsync('INSERT OR IGNORE INTO receipts VALUES (?)', job.event.id);
        await tx.runAsync('DELETE FROM outbox WHERE id=?', job.event.id);
      });
      if (job.uri) {
        const photo = new File(job.uri);
        if (photo.exists) photo.delete();
      }
    },
    async drafts(): Promise<LocalDraft[]> {
      const rows = await db.getAllAsync<{ value: string }>('SELECT value FROM drafts ORDER BY rowid');
      return rows.map(row => JSON.parse(row.value));
    },
    async saveDraft(draft: LocalDraft) {
      await db.runAsync('INSERT OR REPLACE INTO drafts VALUES (?, ?)', draft.label.tracking, JSON.stringify(draft));
    },
    async removeDraft(tracking: string) {
      await db.runAsync('DELETE FROM drafts WHERE tracking=?', tracking);
    },
  };
}
export type Storage = Awaited<ReturnType<typeof openStorage>>;
