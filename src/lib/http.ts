import { NextResponse } from "next/server";
import type { ZodError } from "zod";

export async function readJson(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, data: await req.json() };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON" }, { status: 400 }),
    };
  }
}

export function invalidRequest(error: ZodError) {
  return NextResponse.json(
    { error: "Invalid request", issues: error.issues },
    { status: 400 },
  );
}
