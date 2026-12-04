import { createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from './env';
import { logger } from '../shared/utils/logger';

/**
 * Object storage for attachments (maintenance photos, quotes…).
 *
 * - Primary driver: RustFS through the S3 API (AWS SDK v3). The bucket is private;
 *   downloads use short-lived presigned URLs generated against S3_PUBLIC_ENDPOINT.
 * - Fallback driver: local filesystem, with HMAC-signed, expiring download links served by the API.
 *   Enabled explicitly (STORAGE_DRIVER=local) or automatically when RustFS is unreachable at startup
 *   and STORAGE_FALLBACK_LOCAL=true.
 *
 * Credentials never leave the API process.
 */

export interface StoredObjectRef {
  id: string;
  objectKey: string;
  originalName: string;
  mimeType: string;
  storageDriver: 's3' | 'local';
  /** API path serving the object with the local driver (defaults to the maintenance attachment route). */
  localDownloadPath?: string;
}

export interface StorageDriver {
  readonly kind: 's3' | 'local';
  readonly bucket: string | null;
  put(objectKey: string, body: Buffer, contentType: string): Promise<void>;
  remove(objectKey: string): Promise<void>;
  signedDownloadUrl(ref: StoredObjectRef): Promise<{ url: string; expiresAt: Date }>;
}

const contentDisposition = (filename: string) =>
  `inline; filename="${filename.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`;

// ---------------------------------------------------------------------------
// S3 / RustFS
// ---------------------------------------------------------------------------
function s3Client(endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: env.S3_REGION,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
  });
}

class S3Storage implements StorageDriver {
  readonly kind = 's3' as const;
  readonly bucket = env.S3_BUCKET;
  private readonly internal = s3Client(env.S3_ENDPOINT);
  /** Presigning is a local computation; using the public endpoint makes links reachable from browsers. */
  private readonly presigner = s3Client(env.S3_PUBLIC_ENDPOINT);

  async ensureBucket(): Promise<void> {
    try {
      await this.internal.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (err as Error).name === 'NotFound' || (err as Error).name === 'NoSuchBucket') {
        await this.internal.send(new CreateBucketCommand({ Bucket: this.bucket }));
        logger.info({ bucket: this.bucket }, 'Created private attachments bucket');
        return;
      }
      throw err;
    }
  }

  async put(objectKey: string, body: Buffer, contentType: string): Promise<void> {
    await this.internal.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: objectKey, Body: body, ContentType: contentType }),
    );
  }

  async remove(objectKey: string): Promise<void> {
    await this.internal.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }));
  }

  async signedDownloadUrl(ref: StoredObjectRef) {
    const expiresIn = env.SIGNED_URL_TTL_SECONDS;
    const url = await getSignedUrl(
      this.presigner,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: ref.objectKey,
        ResponseContentType: ref.mimeType,
        ResponseContentDisposition: contentDisposition(ref.originalName),
      }),
      { expiresIn },
    );
    return { url, expiresAt: new Date(Date.now() + expiresIn * 1000) };
  }
}

// ---------------------------------------------------------------------------
// Local filesystem fallback
// ---------------------------------------------------------------------------
const localRoot = path.resolve(env.LOCAL_STORAGE_DIR);
const signingKey = createHmac('sha256', env.JWT_ACCESS_SECRET).update('r13-local-storage').digest();

function signLocal(attachmentId: string, expires: number): string {
  return createHmac('sha256', signingKey).update(`${attachmentId}.${expires}`).digest('base64url');
}

export function verifyLocalSignature(attachmentId: string, expires: number, signature: string): boolean {
  if (!Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(signLocal(attachmentId, expires));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

function localPath(objectKey: string): string {
  const resolved = path.resolve(localRoot, objectKey);
  if (!resolved.startsWith(localRoot + path.sep)) throw new Error('Invalid object key');
  return resolved;
}

export function openLocalObject(objectKey: string): Readable | null {
  const file = localPath(objectKey);
  return existsSync(file) ? createReadStream(file) : null;
}

class LocalStorage implements StorageDriver {
  readonly kind = 'local' as const;
  readonly bucket = null;

  async put(objectKey: string, body: Buffer): Promise<void> {
    const file = localPath(objectKey);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body, { flag: 'wx' });
  }

  async remove(objectKey: string): Promise<void> {
    await unlink(localPath(objectKey)).catch(() => undefined);
  }

  async signedDownloadUrl(ref: StoredObjectRef) {
    const expires = Math.floor(Date.now() / 1000) + env.SIGNED_URL_TTL_SECONDS;
    const sig = signLocal(ref.id, expires);
    const downloadPath = ref.localDownloadPath ?? `/api/v1/maintenance/attachments/${ref.id}/download`;
    const url = `${env.PUBLIC_API_URL.replace(/\/$/, '')}${downloadPath}?expires=${expires}&sig=${sig}`;
    return { url, expiresAt: new Date(expires * 1000) };
  }
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------
const local = new LocalStorage();
let active: StorageDriver = env.STORAGE_DRIVER === 'local' ? local : new S3Storage();
let s3: S3Storage | null = active instanceof S3Storage ? active : null;

export async function initStorage(): Promise<void> {
  if (!(active instanceof S3Storage)) {
    await mkdir(localRoot, { recursive: true });
    logger.info({ dir: localRoot }, 'Using local attachment storage');
    return;
  }
  try {
    await active.ensureBucket();
    logger.info({ endpoint: env.S3_ENDPOINT, bucket: env.S3_BUCKET }, 'RustFS/S3 storage ready');
  } catch (err) {
    if (!env.STORAGE_FALLBACK_LOCAL) throw err;
    logger.warn(
      { err: (err as Error).message, endpoint: env.S3_ENDPOINT },
      'RustFS unreachable — falling back to local attachment storage',
    );
    await mkdir(localRoot, { recursive: true });
    active = local;
  }
}

export function getStorage(): StorageDriver {
  return active;
}

/** Resolves the driver that stored a given object (objects keep working after a driver switch). */
export function storageFor(driver: 's3' | 'local'): StorageDriver {
  if (driver === 'local') return local;
  if (!s3) s3 = new S3Storage();
  return s3;
}
