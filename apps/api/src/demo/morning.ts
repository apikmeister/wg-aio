import type { PoolClient } from "pg";
import { STORY_DAY } from "./seed/index.js";
import { bayId, BRANCHES } from "./seed/catalogue.js";
import { persona, staffId } from "./seed/people.js";

type Query = Pick<PoolClient, "query">;

const STARTED: [plate: string, detailer: string][] = [
  ["VDK 2231", "kumar"],
  ["WVA 88", "hafiz"],
  ["BPP 7350", "weijie"],
];

// a confirmed Booking checked in and under way, as Front Desk and the Branch Manager would leave it
async function start(q: Query, bookingId: string, detailer: string) {
  await q.query(
    `WITH b AS (UPDATE booking SET status = 'checked_in', deposit_outcome = CASE WHEN deposit_required_sen > 0
                  THEN 'applied'::deposit_outcome END WHERE id = $1 AND status = 'confirmed' RETURNING *),
          j AS (INSERT INTO job (id, code, branch_id, bay_id, booking_id, customer_id, vehicle_id, step, size_class,
                                 mileage_km, assigned_detailer_id, occupied_range)
                SELECT gen_random_uuid(), 'JM' || upper(substr(md5(id::text), 1, 7)), branch_id, bay_id, id, customer_id, vehicle_id, 'in_progress',
                       size_class, 48000, $2, time_range FROM b RETURNING id)
     UPDATE bay_claim SET booking_id = NULL, job_id = (SELECT id FROM j) WHERE booking_id = $1`,
    [bookingId, staffId(detailer)],
  );
}

// Saturday morning up to 10:40 as beats 2 and 3 leave it: Ahmad's Civic in G2 with Amir, the 10:00 cars under way
export async function playMorning(q: Query) {
  const ahmad = persona("ahmad").phone;
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO booking (id, code, branch_id, bay_id, time_range, customer_id, vehicle_id, kind, status, size_class,
                          deposit_required_sen, source, created_by_login_id, qr_token_hash)
     SELECT gen_random_uuid(), 'BSTORYG2', $1, $2, tstzrange($3, $4), c.id, v.id, 'service', 'confirmed', 'M', 10000, 'online',
            l.id, decode(md5('story:g2'), 'hex')
     FROM customer c JOIN vehicle v ON v.owner_customer_id = c.id AND v.plate = 'WXY 8812'
     JOIN login l ON l.customer_id = c.id WHERE c.phone = $5
     RETURNING id`,
    [BRANCHES.chr.id, bayId("chr", "G2"), `${STORY_DAY} 10:00+08`, `${STORY_DAY} 20:30+08`, ahmad],
  );
  const g2 = rows[0]!.id;
  await q.query(
    "INSERT INTO bay_claim (id, bay_id, time_range, booking_id) SELECT gen_random_uuid(), bay_id, time_range, id FROM booking WHERE id = $1",
    [g2],
  );
  await start(q, g2, "amir");

  for (const [plate, detailer] of STARTED) {
    const { rows: found } = await q.query<{ id: string }>(
      `SELECT b.id FROM booking b JOIN vehicle v ON v.id = b.vehicle_id
       WHERE v.plate = $1 AND b.branch_id = $2 AND lower(b.time_range) = $3`,
      [plate, BRANCHES.chr.id, `${STORY_DAY} 10:00+08`],
    );
    await start(q, found[0]!.id, detailer);
  }
}
