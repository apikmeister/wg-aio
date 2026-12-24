import { randomUUID } from "node:crypto";
import { CreateBucketCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, inject } from "vitest";
import type { S3Settings } from "../src/config.js";
import { createS3Client, createS3Storage } from "../src/uploads/storage.js";
import type { Storage } from "../src/uploads/storage.js";

export function useStorage() {
  const box = {} as {
    settings: S3Settings;
    storage: Storage;
    client: ReturnType<typeof createS3Client>;
  };
  beforeAll(async () => {
    const settings: S3Settings = {
      ...inject("minio"),
      region: "us-east-1",
      bucket: `wg-photos-${randomUUID()}`,
      forcePathStyle: true,
    };
    const client = createS3Client(settings);
    await client.send(new CreateBucketCommand({ Bucket: settings.bucket }));
    Object.assign(box, { settings, client, storage: createS3Storage(settings) });
  }, 120_000);
  afterAll(() => box.client?.destroy());

  return Object.assign(box, {
    async exists(key: string) {
      try {
        await box.client.send(new HeadObjectCommand({ Bucket: box.settings.bucket, Key: key }));
        return true;
      } catch (e) {
        if ((e as { name?: string }).name === "NotFound") return false;
        throw e;
      }
    },
    async keys(prefix: string) {
      const res = await box.client.send(new ListObjectsV2Command({ Bucket: box.settings.bucket, Prefix: prefix }));
      return (res.Contents ?? []).map((o) => o.Key!);
    },
    async put(key: string, body: Buffer) {
      await box.client.send(new PutObjectCommand({ Bucket: box.settings.bucket, Key: key, Body: body }));
    },
  });
}

// the browser's half: a multipart POST straight to the bucket, file last
export async function postToBucket(
  presigned: { url: string; fields: Record<string, string> },
  file: Buffer,
  over: Record<string, string> = {},
) {
  const form = new FormData();
  for (const [k, v] of Object.entries({ ...presigned.fields, ...over })) form.append(k, v);
  form.append("file", new Blob([new Uint8Array(file)]), "photo.jpg");
  return fetch(presigned.url, { method: "POST", body: form });
}
