import sharp from "sharp";

export const MAX_SIDE = 1600;
// well past a phone camera, well short of a decompression bomb
const MAX_INPUT_PIXELS = 50_000_000;

type Kind = "jpeg" | "png" | "webp" | "heif";

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis"]);

// what the bytes say the file is, whatever it was called or sent as
export function sniff(buf: Buffer): Kind | undefined {
  const ascii = (from: number, to: number) => buf.subarray(from, to).toString("latin1");
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (ascii(4, 8) === "ftyp" && HEIC_BRANDS.has(ascii(8, 12))) return "heif";
  return undefined;
}

export type CleanImage = { data: Buffer; width: number; height: number };

// a fresh WebP: the re-encode leaves EXIF, GPS, ICC and XMP behind
export async function cleanImage(buf: Buffer): Promise<CleanImage | undefined> {
  const kind = sniff(buf);
  if (!kind) return undefined;
  try {
    const image = sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" });
    if ((await image.metadata()).format !== kind) return undefined;
    const { data, info } = await image
      .autoOrient()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    return undefined;
  }
}
