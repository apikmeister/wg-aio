import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { bay, branch, login, vehicle } from "../db/schema/index.js";
import type { job as jobTable } from "../db/schema/index.js";
import { inLanguage, tellCustomer } from "../messages/customer.js";
import { linkChannel } from "../messages/outbox.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";

// 38000 -> RM380.00, 105000 -> RM1,050.00
export const ringgit = (sen: number) => `RM${(sen / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

type Change = {
  job: { id: string; code: string; customerId: string };
  version: number;
  totalSen: number;
  bookedTotalSen: number;
  // set when the Customer has to approve
  link?: string;
};

// "Agreed Work changed" by WhatsApp in the Customer's language, and on their bell
export async function sendAgreedWorkChanged(via: Pick<Db, "select" | "insert">, outbox: Outbox, change: Change) {
  const { job, version, totalSen, bookedTotalSen, link } = change;
  await tellCustomer(via, outbox, job.customerId, {
    event: link ? "agreed_work.approve" : "agreed_work.changed",
    template: link ? "agreedWorkApprove" : "agreedWorkChanged",
    values: { code: job.code, total: ringgit(totalSen), booked: ringgit(bookedTotalSen), link: link ?? "" },
    params: { jobId: job.id, code: job.code, version, totalSen, bookedTotalSen },
  });
}

// "Honda Civic FE (WXY 8812)", or whichever half is known
export const vehicleName = (row: { plate: string | null; make: string | null; model: string | null } | undefined) => {
  const name = [row?.make, row?.model].filter(Boolean).join(" ");
  return name && row?.plate ? `${name} (${row.plate})` : name || row?.plate || "";
};

type ReadyJob = Pick<typeof jobTable.$inferSelect, "id" | "code" | "customerId" | "branchId" | "vehicleId">;

// "Job Ready" by WhatsApp in the Customer's message language, and on their bell
export async function sendJobReady(via: Pick<Db, "select" | "insert">, outbox: Outbox, job: ReadyJob, link: string) {
  const [place] = await via.select({ name: branch.name }).from(branch).where(eq(branch.id, job.branchId));
  const [vehicleRow] = await via
    .select({ plate: vehicle.plate, make: vehicle.make, model: vehicle.model })
    .from(vehicle)
    .where(eq(vehicle.id, job.vehicleId));
  await tellCustomer(via, outbox, job.customerId, {
    event: "job.ready",
    template: "jobReady",
    values: (language) => ({
      vehicle: vehicleName(vehicleRow),
      branch: inLanguage(place!.name, language),
      code: job.code,
      link,
    }),
    params: { jobId: job.id, code: job.code },
  });
}

// a Problem reported with a photo and no words
const PHOTO_ONLY = { en: "see the photo", ms: "lihat foto", "zh-CN": "请看照片" };

type ProblemReport = {
  job: Pick<typeof jobTable.$inferSelect, "code" | "branchId" | "bayId" | "vehicleId">;
  byLoginId: string;
  note: string;
};

// a Problem goes to the Branch's Front Desk and Branch Manager, each in their own language
export async function sendProblemReported(via: Pick<Db, "select" | "insert">, outbox: Outbox, report: ProblemReport) {
  const { job, byLoginId, note } = report;
  const [reporter] = await via.select({ name: login.staffDisplayName }).from(login).where(eq(login.id, byLoginId));
  const [vehicleRow] = await via
    .select({ plate: vehicle.plate, make: vehicle.make, model: vehicle.model })
    .from(vehicle)
    .where(eq(vehicle.id, job.vehicleId));
  const [jobBay] = await via.select({ code: bay.code }).from(bay).where(eq(bay.id, job.bayId));
  const staff = await via
    .select({ id: login.id, email: login.email, phone: login.phone, language: login.uiLanguage })
    .from(login)
    .where(
      and(
        eq(login.staffBranchId, job.branchId),
        inArray(login.staffRole, ["front_desk", "branch_manager"]),
        eq(login.staffActive, true),
        isNull(login.disabledAt),
      ),
    );
  const values = {
    by: reporter?.name ?? "",
    code: job.code,
    vehicle: vehicleRow?.plate ?? [vehicleRow?.make, vehicleRow?.model].filter(Boolean).join(" "),
    bay: jobBay?.code ?? "",
    note,
  };
  for (const to of staff) {
    const toAddress = to.email ?? to.phone;
    if (!toAddress) continue;
    await outbox.send(
      {
        channel: linkChannel(to.email),
        toLoginId: to.id,
        toAddress,
        language: to.language,
        event: "job.problem",
        body: render("jobProblem", to.language, { ...values, note: note || PHOTO_ONLY[to.language] }),
      },
      via,
    );
  }
}
