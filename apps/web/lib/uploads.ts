import type { ChangeEvent } from "react";
import type { paths } from "@wg/contract/client";
import { api, dataOrThrow } from "@/lib/api/browser";

export type JobPhotoPurpose = NonNullable<
  paths["/api/admin/uploads"]["post"]["requestBody"]
>["content"]["application/json"]["purpose"];

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type PhotoType = (typeof PHOTO_TYPES)[number];
const LONG_SIDE = 1600;

export const isPhotoType = (type: string): type is PhotoType => (PHOTO_TYPES as readonly string[]).includes(type);

// empties the input so the same file can be picked again
export function takePicked(e: ChangeEvent<HTMLInputElement>) {
  const files = [...(e.target.files ?? [])];
  e.target.value = "";
  return { files, allPhotos: files.every((f) => isPhotoType(f.type)) };
}

// big camera photos shrink to 1600 px on the long side before they leave the browser
async function shrunk(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== "function") return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = LONG_SIDE / Math.max(bitmap.width, bitmap.height);
  if (scale >= 1) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return blob ?? file;
}

// ask for a presigned POST, send the file straight to the bucket, then have the backend check it
export async function uploadJobPhoto(jobId: string, file: File, purpose: JobPhotoPurpose) {
  const blob = await shrunk(file);
  const contentType = blob === file ? (file.type as PhotoType) : "image/jpeg";
  const presigned = await dataOrThrow(
    api.POST("/api/admin/uploads", { body: { purpose, ownerId: jobId, contentType, bytes: blob.size } }),
  );
  const form = new FormData();
  for (const [name, value] of Object.entries(presigned.fields)) form.append(name, value);
  form.append("file", blob, file.name);
  const sent = await fetch(presigned.url, { method: "POST", body: form });
  if (!sent.ok) throw new Error(`the bucket answered ${sent.status}`);
  return dataOrThrow(
    api.POST("/api/admin/uploads/{uploadId}/complete", { params: { path: { uploadId: presigned.uploadId } } }),
  );
}
