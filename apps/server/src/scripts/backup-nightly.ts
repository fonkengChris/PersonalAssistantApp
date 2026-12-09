/**
 * Nightly off-site backup (Stage 18), run by the Render cron job `pa-backup` (Dockerfile.backup).
 *
 * 1. scripts/backup.sh makes an encrypted pg_dump (BACKUP_PASSPHRASE; nothing unencrypted on disk).
 * 2. The file goes to an S3-compatible bucket (Cloudflare R2 or Backblaze B2) under `pa/`.
 * 3. Backups older than BACKUP_RETENTION_DAYS are deleted, always keeping the newest few.
 * 4. healthchecks.io is pinged at start, on success and on failure, so a missed night alerts you.
 *
 * Uses only Bun built-ins (S3Client, $), so the image needs no node_modules.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { $, S3Client } from "bun";

export const PREFIX = "pa/";
const KEY_TIME = /pa-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump\.gpg$/;

/** When a backup was made, from its name (pa-20261209T023000Z.dump.gpg); null if not one of ours. */
export function backupTime(key: string): Date | null {
  const m = KEY_TIME.exec(key);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number) as number[];
  return new Date(Date.UTC(y as number, (mo as number) - 1, d, h, mi, s));
}

/**
 * Which backups to delete: those older than `retentionDays`, but never any of the newest
 * `keepAtLeast` (so a run of failed nights can't age out the last good copies).
 * Keys that aren't backups are never touched.
 */
export function keysToPrune(
  keys: string[],
  now: Date,
  retentionDays: number,
  keepAtLeast: number,
): string[] {
  const cutoff = now.getTime() - retentionDays * 86_400_000;
  return keys
    .map((key) => ({ key, at: backupTime(key) }))
    .filter((b): b is { key: string; at: Date } => b.at !== null)
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(keepAtLeast)
    .filter((b) => b.at.getTime() < cutoff)
    .map((b) => b.key);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function ping(url: string, suffix = "", body?: string) {
  if (!url) return;
  try {
    await fetch(url + suffix, { method: "POST", body, signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    console.warn("healthchecks.io ping failed", err); // never fail the backup over a ping
  }
}

async function listAll(s3: S3Client): Promise<string[]> {
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const page = await s3.list({ prefix: PREFIX, continuationToken });
    for (const o of page.contents ?? []) keys.push(o.key);
    continuationToken = page.isTruncated ? page.nextContinuationToken : undefined;
  } while (continuationToken);
  return keys;
}

export async function runBackup() {
  const databaseUrl = required("DATABASE_URL");
  required("BACKUP_PASSPHRASE"); // read by backup.sh
  const s3 = new S3Client({
    endpoint: required("S3_ENDPOINT"),
    bucket: required("S3_BUCKET"),
    accessKeyId: required("S3_ACCESS_KEY_ID"),
    secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
    region: process.env.S3_REGION || "auto",
  });
  const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS || 30);
  const script =
    process.env.BACKUP_SCRIPT || join(import.meta.dir, "../../../../scripts/backup.sh");

  const dir = await mkdtemp(join(tmpdir(), "pa-backup-"));
  try {
    const file = (await $`${script} ${databaseUrl} ${dir}`.text()).trim();
    const key = PREFIX + basename(file);
    const size = Bun.file(file).size;
    await s3.write(key, Bun.file(file));
    const uploaded = await s3.stat(key);
    if (uploaded.size !== size)
      throw new Error(`Upload size mismatch: ${uploaded.size} != ${size}`);
    console.log(`Uploaded ${key} (${size} bytes, encrypted).`);

    const prune = keysToPrune(await listAll(s3), new Date(), retentionDays, 7);
    for (const old of prune) await s3.delete(old);
    if (prune.length)
      console.log(`Deleted ${prune.length} backup(s) older than ${retentionDays} days.`);
    return key;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const healthcheck = process.env.BACKUP_HEALTHCHECKS_PING_URL || "";
  await ping(healthcheck, "/start");
  try {
    const key = await runBackup();
    await ping(healthcheck, "", `Uploaded ${key}`);
  } catch (err) {
    console.error("Backup failed", err);
    await ping(healthcheck, "/fail", String(err));
    process.exit(1);
  }
}
