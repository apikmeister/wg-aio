import { describe, expect, it } from "vitest";
import { can, holdsPermission, jobsVisibleAt } from "../src/auth/permissions.js";
import type { Login } from "../src/auth/permissions.js";

const owner: Login = { id: "owner", role: "owner", branchId: null, customerId: "c-owner" };
const manager: Login = { id: "siew", role: "branchManager", branchId: "cheras", customerId: null };
const frontDesk: Login = { id: "nurul", role: "frontDesk", branchId: "cheras", customerId: "c-nurul" };
const detailer: Login = { id: "amir", role: "detailer", branchId: "cheras", customerId: null };
const sales: Login = { id: "farid", role: "sales", branchId: null, customerId: null };

describe("can()", () => {
  it("lets the Owner act at every Branch", () => {
    expect(can(owner, "job.qc", { branchId: "kd" }).ok).toBe(true);
    expect(can(owner, "board.move", { branchId: "okr" }).ok).toBe(true);
  });

  it("keeps Branch staff to their own Branch", () => {
    expect(can(manager, "job.qc", { branchId: "cheras" }).ok).toBe(true);
    expect(can(manager, "job.qc", { branchId: "kd" }).ok).toBe(false);
    expect(can(frontDesk, "board.move", { branchId: "kd" }).ok).toBe(false);
  });

  it("refuses anything a role isn't mapped to", () => {
    expect(can(frontDesk, "job.qc", { branchId: "cheras" }).ok).toBe(false);
    expect(can(sales, "board.view", { branchId: "cheras" }).ok).toBe(false);
    expect(can(manager, "refund.approve", {}).ok).toBe(false);
  });

  it("shows a Detailer only today's board and only their assigned Jobs", () => {
    expect(can(detailer, "board.view", { branchId: "cheras", isToday: true }).ok).toBe(true);
    expect(can(detailer, "board.view", { branchId: "cheras", isToday: false }).ok).toBe(false);
    expect(can(detailer, "board.move", { branchId: "cheras", isToday: true }).ok).toBe(false);
    expect(can(detailer, "job.advanceStep", { branchId: "cheras", assignedDetailerId: "amir" }).ok).toBe(true);
    expect(can(detailer, "job.advanceStep", { branchId: "cheras", assignedDetailerId: "hafiz" }).ok).toBe(false);
  });

  it("gives the board in full to the desk roles and limited to a Detailer", () => {
    expect(can(owner, "board.view", { branchId: "kd" })).toEqual({ ok: true, view: "full" });
    expect(can(manager, "board.view", { branchId: "cheras" })).toEqual({ ok: true, view: "full" });
    expect(can(frontDesk, "board.view", { branchId: "cheras" })).toEqual({ ok: true, view: "full" });
    expect(can(detailer, "board.view", { branchId: "cheras", isToday: true })).toEqual({
      ok: true,
      view: "limited",
      todayOnly: true,
    });
  });

  it("lets the Owner and Sales see every Branch, and Branch staff their own", () => {
    for (const login of [owner, sales]) expect(can(login, "branches.view", { branchId: "kd" }).ok).toBe(true);
    for (const login of [manager, frontDesk, detailer]) {
      expect(can(login, "branches.view", { branchId: "cheras" }).ok).toBe(true);
      expect(can(login, "branches.view", { branchId: "kd" }).ok).toBe(false);
    }
  });

  it("lets Front Desk assign a Detailer only while the Job is at check-in", () => {
    expect(can(frontDesk, "job.assignDetailer", { branchId: "cheras", jobStage: "checkIn" }).ok).toBe(true);
    expect(can(frontDesk, "job.assignDetailer", { branchId: "cheras", jobStage: "inProgress" }).ok).toBe(false);
    expect(can(manager, "job.assignDetailer", { branchId: "cheras", jobStage: "inProgress" }).ok).toBe(true);
  });

  it("never lets anyone act on their own linked Customer, not even the Owner", () => {
    expect(can(owner, "checkout.counter", { branchId: "cheras", customerId: "c-owner" }).ok).toBe(false);
    expect(can(frontDesk, "checkout.counter", { branchId: "cheras", customerId: "c-nurul" }).ok).toBe(false);
    expect(can(frontDesk, "checkout.counter", { branchId: "cheras", customerId: "c-ahmad" }).ok).toBe(true);
  });

  it("lets a Customer book only for themselves, and no Staff role books online", () => {
    const ahmad: Login = { id: "ahmad", role: "customer", branchId: null, customerId: "c-ahmad" };
    expect(can(ahmad, "booking.create", { customerId: "c-ahmad" }).ok).toBe(true);
    expect(can(ahmad, "booking.create", { customerId: "c-farah" }).ok).toBe(false);
    expect(can(ahmad, "booking.create", {}).ok).toBe(false);
    expect(can(owner, "booking.create", { customerId: "c-ahmad" }).ok).toBe(false);
    expect(can(ahmad, "booking.staffCreate", { customerId: "c-ahmad", branchId: "cheras" }).ok).toBe(false);
  });

  it("lets a Customer reschedule and cancel only their own Bookings; staff only at their Branch", () => {
    const ahmad: Login = { id: "ahmad", role: "customer", branchId: null, customerId: "c-ahmad" };
    for (const key of ["booking.reschedule", "booking.cancel"] as const) {
      expect(can(ahmad, key, { customerId: "c-ahmad" }).ok).toBe(true);
      expect(can(ahmad, key, { customerId: "c-farah" }).ok).toBe(false);
      expect(can(frontDesk, key, { branchId: "cheras", customerId: "c-ahmad" }).ok).toBe(true);
      expect(can(frontDesk, key, { branchId: "klang", customerId: "c-ahmad" }).ok).toBe(false);
      expect(can(frontDesk, key, { branchId: "cheras", customerId: "c-nurul" }).ok).toBe(false);
      expect(can(detailer, key, { branchId: "cheras", customerId: "c-ahmad" }).ok).toBe(false);
      expect(can(sales, key, { customerId: "c-ahmad" }).ok).toBe(false);
    }
  });

  it("lets a Customer read only their own Member App records", () => {
    const ahmad: Login = { id: "ahmad", role: "customer", branchId: null, customerId: "c-ahmad" };
    expect(can(ahmad, "club.view", { customerId: "c-ahmad" }).ok).toBe(true);
    expect(can(ahmad, "club.view", { customerId: "c-farah" }).ok).toBe(false);
    expect(can(ahmad, "club.view", {}).ok).toBe(false);
    expect(can(owner, "club.view", { customerId: "c-owner" }).ok).toBe(false);
  });

  it("lets a Customer pay online only for their own Jobs, and no Staff role pays online", () => {
    const ahmad: Login = { id: "ahmad", role: "customer", branchId: null, customerId: "c-ahmad" };
    expect(can(ahmad, "checkout.online", { customerId: "c-ahmad" }).ok).toBe(true);
    expect(can(ahmad, "checkout.online", { customerId: "c-farah" }).ok).toBe(false);
    for (const login of [owner, manager, frontDesk]) {
      expect(can(login, "checkout.online", { customerId: "c-ahmad", branchId: "cheras" }).ok).toBe(false);
    }
  });

  it("lets a Customer change only their own records, like their Garage, and no Staff role does it for them", () => {
    const ahmad: Login = { id: "ahmad", role: "customer", branchId: null, customerId: "c-ahmad" };
    expect(can(ahmad, "profile.edit", { customerId: "c-ahmad" }).ok).toBe(true);
    expect(can(ahmad, "profile.edit", { customerId: "c-farah" }).ok).toBe(false);
    expect(can(ahmad, "profile.edit", {}).ok).toBe(false);
    for (const staff of [owner, manager, frontDesk, detailer, sales]) {
      expect(can(staff, "profile.edit", { customerId: "c-ahmad" }).ok).toBe(false);
    }
  });

  it("needs a Manager PIN for voids, and Front Desk can only ask for one", () => {
    expect(can(manager, "payment.void", { branchId: "cheras" })).toEqual({ ok: true, needs: "managerPin" });
    expect(can(manager, "payment.void", { branchId: "kd" }).ok).toBe(false);
    expect(can(frontDesk, "payment.void", { branchId: "cheras" })).toEqual({ ok: true, needs: "managerPin" });
    expect(can(detailer, "payment.void", { branchId: "cheras" }).ok).toBe(false);
  });

  it("gives Sales the limited Customer view and car-sale refunds only", () => {
    expect(can(sales, "customer.view", { customerId: "c-ahmad" })).toEqual({ ok: true, view: "limited" });
    expect(can(frontDesk, "customer.view", { customerId: "c-ahmad" })).toEqual({ ok: true, view: "full" });
    expect(can(sales, "refund.raise", { refundOf: "car_sale" }).ok).toBe(true);
    expect(can(sales, "refund.raise", { refundOf: "job", branchId: "cheras" }).ok).toBe(false);
    expect(can(manager, "refund.raise", { refundOf: "job", branchId: "cheras" }).ok).toBe(true);
    expect(can(manager, "refund.raise", { refundOf: "car_sale" }).ok).toBe(false);
  });

  it("lets a Branch Manager manage only their own Front Desk and Detailers", () => {
    expect(can(manager, "staff.manage", { branchId: "cheras", staffRole: "detailer" }).ok).toBe(true);
    expect(can(manager, "staff.manage", { branchId: "cheras", staffRole: "branchManager" }).ok).toBe(false);
    expect(can(manager, "staff.manage", { branchId: "kd", staffRole: "frontDesk" }).ok).toBe(false);
    expect(can(owner, "staff.manage", { branchId: "kd", staffRole: "branchManager" }).ok).toBe(true);
  });

  it("caps a Branch Manager's Points adjustment and refuses one with no amount", () => {
    expect(can(manager, "points.adjust", { branchId: "cheras", amount: -500 })).toEqual({ ok: true });
    expect(can(manager, "points.adjust", { branchId: "cheras", amount: 501 })).toEqual({
      ok: true,
      needs: "ownerApproval",
    });
    expect(can(manager, "points.adjust", { branchId: "cheras" }).ok).toBe(false);
    expect(can(manager, "points.adjust", { branchId: "cheras", amount: Number.NaN }).ok).toBe(false);
  });

  it("scopes reports and settings by role", () => {
    expect(can(frontDesk, "reports.view", { branchId: "cheras", report: "todaysTakings", isToday: true }).ok).toBe(
      true,
    );
    expect(can(frontDesk, "reports.view", { branchId: "cheras", report: "todaysTakings", isToday: false }).ok).toBe(
      false,
    );
    expect(can(frontDesk, "reports.view", { branchId: "cheras", report: "revenue" }).ok).toBe(false);
    expect(can(sales, "reports.view", { report: "mySales" }).ok).toBe(true);
    expect(can(manager, "settings.edit", { branchId: "cheras", setting: "closed_dates" }).ok).toBe(true);
    expect(can(manager, "settings.edit", { branchId: "cheras", setting: "prices" }).ok).toBe(false);
  });

  it("lets only Branch Managers and the Owner hold a Manager PIN, approving at their own Branch", () => {
    expect(can(owner, "managerPin.set", {}).ok).toBe(true);
    expect(can(manager, "managerPin.set", {}).ok).toBe(true);
    expect(can(frontDesk, "managerPin.set", {}).ok).toBe(false);
    expect(can(owner, "managerPin.approve", { branchId: "kd" }).ok).toBe(true);
    expect(can(manager, "managerPin.approve", { branchId: "cheras" }).ok).toBe(true);
    expect(can(manager, "managerPin.approve", { branchId: "kd" }).ok).toBe(false);
    expect(can(detailer, "managerPin.approve", { branchId: "cheras" }).ok).toBe(false);
  });
});

describe("own Profile", () => {
  it("lets every Staff role edit their own Profile, and no Customer", () => {
    for (const login of [owner, manager, frontDesk, detailer, sales]) {
      expect(can(login, "staffProfile.edit", {}).ok, login.role).toBe(true);
    }
    const customer: Login = { id: "aina", role: "customer", branchId: null, customerId: "c-aina" };
    expect(can(customer, "staffProfile.edit", {}).ok).toBe(false);
  });
});

describe("jobsVisibleAt()", () => {
  it("says which of a Branch's Jobs each role sees", () => {
    expect(jobsVisibleAt(owner, "kd")).toBe("all");
    expect(jobsVisibleAt(manager, "cheras")).toBe("all");
    expect(jobsVisibleAt(frontDesk, "cheras")).toBe("all");
    expect(jobsVisibleAt(detailer, "cheras")).toBe("assigned");
    expect(jobsVisibleAt(manager, "kd")).toBeNull();
    expect(jobsVisibleAt(detailer, "kd")).toBeNull();
    expect(jobsVisibleAt(sales, "cheras")).toBeNull();
  });
});

describe("holdsPermission()", () => {
  it("says whether a role has a permission at all, whatever the target", () => {
    expect(holdsPermission(owner, "staff.manage")).toBe(true);
    expect(holdsPermission(manager, "staff.manage")).toBe(true);
    for (const login of [frontDesk, detailer, sales]) expect(holdsPermission(login, "staff.manage")).toBe(false);
  });
});
