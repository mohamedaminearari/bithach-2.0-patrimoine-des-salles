import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Request } from 'express';
import multer from 'multer';
import { ALLOWED_ATTACHMENT_MIME_TYPES, ERROR_CODES, MAX_ATTACHMENTS_PER_UPLOAD } from '@r13/shared';
import type { Queryable } from '../../config/database';
import { env } from '../../config/env';
import { getStorage } from '../../config/storage';
import { AppError } from '../../shared/errors';
import { insertAttachment } from './maintenance.repository';

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'application/pdf': '.pdf',
};

/** Multipart parser: files are kept in memory (bounded by UPLOAD_MAX_BYTES × MAX_ATTACHMENTS_PER_UPLOAD). */
export const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.UPLOAD_MAX_BYTES, files: MAX_ATTACHMENTS_PER_UPLOAD, fields: 20, fieldSize: 16 * 1024 },
  fileFilter: (_req: Request, file, cb) => {
    if ((ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.mimetype)) return cb(null, true);
    cb(new AppError(415, ERROR_CODES.UNSUPPORTED_MEDIA_TYPE, `Type de fichier non autorisé : ${file.mimetype}`));
  },
});

/** Checks the file signature so that a renamed executable cannot pass as an image. */
export function matchesSignature(mime: string, buf: Buffer): boolean {
  if (buf.length < 12) return false;
  switch (mime) {
    case 'image/jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/png':
      return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp':
      return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'image/heic':
      return buf.subarray(4, 8).toString('ascii') === 'ftyp' && /^(heic|heix|hevc|mif1|msf1)$/.test(buf.subarray(8, 12).toString('ascii'));
    case 'application/pdf':
      return buf.subarray(0, 5).toString('ascii') === '%PDF-';
    default:
      return false;
  }
}

/** Keeps a readable, safe display name (the storage key never uses it). */
export function safeFilename(name: string): string {
  const base = path.basename(name).normalize('NFC');
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_').trim();
  return (cleaned || 'piece-jointe').slice(0, 120);
}

export function validateFiles(files: Express.Multer.File[]): void {
  for (const file of files) {
    if (!matchesSignature(file.mimetype, file.buffer)) {
      throw new AppError(
        415,
        ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
        `Le contenu de « ${safeFilename(file.originalname)} » ne correspond pas à son type déclaré`,
      );
    }
  }
}

/**
 * Uploads files to object storage and records their metadata in the same DB transaction.
 * Returns the stored keys so the caller can delete them if the transaction later fails.
 */
export async function storeAttachments(
  db: Queryable,
  ticketId: string,
  files: Express.Multer.File[],
  uploadedById: string,
  uploadedKeys: string[],
): Promise<void> {
  const storage = getStorage();
  for (const file of files) {
    const objectKey = `tickets/${ticketId}/${randomUUID()}${EXTENSIONS[file.mimetype] ?? ''}`;
    try {
      await storage.put(objectKey, file.buffer, file.mimetype);
    } catch (err) {
      throw new AppError(502, ERROR_CODES.STORAGE_ERROR, "Le stockage des pièces jointes est indisponible", {
        cause: (err as Error).message,
      });
    }
    uploadedKeys.push(objectKey);
    await insertAttachment(db, {
      ticketId,
      storageDriver: storage.kind,
      bucket: storage.bucket,
      objectKey,
      originalName: safeFilename(file.originalname),
      mimeType: file.mimetype,
      sizeBytes: file.size,
      uploadedById,
    });
  }
}

export async function removeUploaded(keys: string[]): Promise<void> {
  const storage = getStorage();
  await Promise.all(keys.map((k) => storage.remove(k).catch(() => undefined)));
}
