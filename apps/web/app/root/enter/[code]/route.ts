import type { NextRequest } from "next/server";
import { enterWithCode } from "@/lib/server/demo-entry";

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  return enterWithCode(request, (await params).code);
}
