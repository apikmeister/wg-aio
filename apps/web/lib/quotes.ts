import type { paths } from "@wg/contract/client";

type Json<P extends keyof paths, M extends keyof paths[P], S extends number = 200> = paths[P][M] extends {
  responses: { [K in S]: { content: { "application/json": infer B } } };
}
  ? B
  : never;

export type ClubQuoteRequest = Json<"/api/club/quotation-requests", "get">["requests"][number];
export type Quotation = Json<"/api/club/quotations/{id}", "get">;
export type QuoteStarts = Json<"/api/club/quotations/{id}/availability", "get">;
export type InboxRequest = Json<"/api/admin/quotation-requests", "get">["requests"][number];
export type VisitStarts = Json<"/api/admin/quotation-requests/{id}/inspection-visit/availability", "get">;

export type MemberQuoteState =
  "waiting" | "inspection" | "issued" | "revised" | "accepted" | "declined" | "expired" | "closed";

// the one word a Member sees for where their request stands, read off the server's statuses
export function memberQuoteState(r: Pick<ClubQuoteRequest, "status" | "quotation">): MemberQuoteState {
  const q = r.quotation;
  if (!q) {
    if (r.status === "inspection_booked") return "inspection";
    return r.status === "closed" ? "closed" : "waiting";
  }
  if (q.status === "issued") return q.revision > 1 ? "revised" : "issued";
  if (q.status === "replaced") return "revised";
  return q.status;
}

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

export const inboxKey = (branchId: string) => ["admin", "quotation-requests", branchId] as const;
