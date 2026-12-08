import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { S3Settings } from "../config.js";
import { MINUTE } from "../time.js";

export const QUARANTINE = "quarantine/";
export const quarantineKey = (uploadId: string) => `${QUARANTINE}${uploadId}`;
export const CLEAN = "clean/";
export const cleanKey = (photoId: string) => `${CLEAN}${photoId}.webp`;
export const LINK_EXPIRY_MS = 5 * MINUTE;

export type PresignedPost = { url: string; fields: Record<string, string> };

// the bucket is private: the browser only ever gets presigned links
export type Storage = {
  presignPost(
    key: string,
    opts: { contentType: string; maxBytes: number; metadata: Record<string, string>; expiresIn: number },
  ): Promise<PresignedPost>;
  presignGet(key: string, expiresIn: number): Promise<string>;
  head(key: string): Promise<{ size: number; metadata: Record<string, string> } | undefined>;
  read(key: string): Promise<Buffer>;
  write(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
  keysOlderThan(prefix: string, before: Date): Promise<string[]>;
};

export function createS3Client(settings: S3Settings) {
  return new S3Client({
    region: settings.region,
    ...(settings.endpoint ? { endpoint: settings.endpoint } : {}),
    forcePathStyle: settings.forcePathStyle,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
    // checksum headers would end up in presigned links the browser can't send
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

export function createS3Storage(settings: S3Settings): Storage {
  const client = createS3Client(settings);
  const Bucket = settings.bucket;

  return {
    async presignPost(key, { contentType, maxBytes, metadata, expiresIn }) {
      const meta = Object.fromEntries(Object.entries(metadata).map(([k, v]) => [`x-amz-meta-${k}`, v]));
      // every field is also an exact-match condition, so the browser can't change any of them
      return createPresignedPost(client, {
        Bucket,
        Key: key,
        Fields: { "Content-Type": contentType, ...meta },
        Conditions: [["content-length-range", 1, maxBytes]],
        Expires: expiresIn,
      });
    },

    presignGet: (key, expiresIn) => getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), { expiresIn }),

    async head(key) {
      try {
        const res = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: res.ContentLength ?? 0, metadata: res.Metadata ?? {} };
      } catch (e) {
        if ((e as { name?: string }).name === "NotFound") return undefined;
        throw e;
      }
    },

    async read(key) {
      const res = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      return Buffer.from(await res.Body!.transformToByteArray());
    },

    async write(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }));
    },

    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },

    async keysOlderThan(prefix, before) {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const res = await client.send(
          new ListObjectsV2Command({ Bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }),
        );
        for (const o of res.Contents ?? []) {
          if (o.Key && o.LastModified && o.LastModified < before) keys.push(o.Key);
        }
        token = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
  };
}
