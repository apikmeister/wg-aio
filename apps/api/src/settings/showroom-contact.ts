import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { putShowroomContactSettingRoute, showroomContactSettingRoute } from "@wg/contract";
import type { ShowroomContactBody, ShowroomContactSetting } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { company } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { Conflict } from "../jobs/change.js";
import { malaysianMobile } from "../phone.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Contact = z.infer<typeof ShowroomContactSetting>;
type Address = NonNullable<Contact["address"]>;

const CONTACT: Area = { name: "showroom_contact", needsPassword: false, refreshes: ["listings"] };
const SELLER = eq(company.code, "wg_automotives");

const contactOf = (row: typeof company.$inferSelect): Contact => ({
  phone: row.phone,
  address: row.address as Address | null,
  mapUrl: row.mapUrl,
});

const isHttps = (link: string) => URL.canParse(link) && new URL(link).protocol === "https:";

// jsonb doesn't keep key order, so the address is compared language by language
const sameAddress = (a: Address | null, b: Address) =>
  !!a &&
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(b).every(([lang, text]) => a[lang as keyof Address] === text);

const sameContact = (was: Contact, now: Contact & { address: Address }) =>
  was.phone === now.phone && was.mapUrl === now.mapUrl && sameAddress(was.address, now.address);

function checked(body: z.infer<typeof ShowroomContactBody>) {
  const errors: { path: string; message: string }[] = [];
  const phone = malaysianMobile(body.phone);
  if (!phone) errors.push({ path: "phone", message: "Not a Malaysian mobile number" });
  const address = Object.fromEntries(Object.entries(body.address).map(([lang, text]) => [lang, text?.trim() ?? ""]));
  for (const [lang, text] of Object.entries(address)) {
    if (!text) errors.push({ path: `address.${lang}`, message: "Blank" });
  }
  const mapUrl = body.mapUrl?.trim() || null;
  if (mapUrl && !isHttps(mapUrl)) errors.push({ path: "mapUrl", message: "Not an https link" });
  if (errors.length || !phone) return { errors };
  return { contact: { phone, address: address as Address, mapUrl } };
}

async function storedContact(db: Pick<Db, "select">) {
  const [row] = await db.select().from(company).where(SELLER);
  return row && contactOf(row);
}

export function showroomContactRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(showroomContactSettingRoute, async (c) => {
    const refused = mayReadArea(c, CONTACT);
    if (refused) return refused;
    const contact = await storedContact(deps.db);
    return c.json(contact ?? { phone: null, address: null, mapUrl: null }, 200);
  });

  app.openapi(putShowroomContactSettingRoute, async (c) => {
    const refused = mayReadArea(c, CONTACT);
    if (refused) return refused;
    const sent = checked(c.req.valid("json"));
    if ("errors" in sent) return problem(c, 422, "validation", { errors: sent.errors });
    const { contact } = sent;

    const result = await saveArea(c, deps, CONTACT, async (tx) => {
      const [row] = await tx.select().from(company).where(SELLER).for("update");
      if (!row) throw new Conflict("unknown-company");
      const was = contactOf(row);
      if (sameContact(was, contact)) return { saved: contact, changed: null };
      await tx
        .update(company)
        .set({ ...contact, updatedAt: sql`now()` })
        .where(SELLER);
      return { saved: contact, changed: { before: was, after: contact } };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
