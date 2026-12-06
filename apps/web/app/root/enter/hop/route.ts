import type { NextRequest } from "next/server";
import { redeemHop } from "@/lib/server/demo-entry";

export function GET(request: NextRequest) {
  return redeemHop(request);
}
