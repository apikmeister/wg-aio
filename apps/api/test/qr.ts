import jsQRModule from "jsqr";
import sharp from "sharp";

// jsqr ships CommonJS typed as an ES default export
const jsQR = jsQRModule as unknown as typeof jsQRModule.default;

// renders the SVG and reads the QR back, the way a webcam or counter scanner would
export async function scanQr(svg: string) {
  const { data, info } = await sharp(Buffer.from(svg))
    .resize(400, 400)
    .flatten({ background: "#fff" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const found = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  if (!found) throw new Error("no QR in the SVG");
  return found.data;
}
