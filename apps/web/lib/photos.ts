import type { paths } from "@wg/contract/client";

type UploadAsk = NonNullable<paths["/api/club/uploads"]["post"]["requestBody"]>["content"]["application/json"];
type PhotoType = UploadAsk["contentType"];

// what the bucket takes; the server checks again, this only explains a HEIC before it's sent
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const satisfies readonly PhotoType[];

export const isPhotoType = (type: string): type is PhotoType => (PHOTO_TYPES as readonly string[]).includes(type);

const LONG_SIDE = 1600;

// big phone photos shrink to 1600 px as JPEG before upload; without a canvas the file goes as it is
export async function shrinkPhoto(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob ?? file;
  } catch {
    return file;
  }
}
