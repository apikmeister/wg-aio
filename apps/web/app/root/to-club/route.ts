import type { NextRequest } from "next/server";
import { continueToClub } from "@/lib/server/demo-entry";

export function GET(request: NextRequest) {
  return continueToClub(request);
}
