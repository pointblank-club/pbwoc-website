import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { createLink, listLinks } from "@/lib/preapproved";
import { withinHourlyLimit } from "@/lib/rate-limit";

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  return NextResponse.json({ links: await listLinks() });
}

/** Makes a new pre-approved link. */
export async function POST(request: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!(await withinHourlyLimit(request.headers, "admin-write"))) {
    return NextResponse.json({ error: "Too many changes. Try again shortly." }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const note = typeof body?.note === "string" ? body.note : "";
  const expires = typeof body?.expiresAt === "string" ? new Date(body.expiresAt) : null;
  if (!note.trim())
    return NextResponse.json(
      { error: "Give the link a name, so you know whose it is." },
      { status: 400 },
    );
  if (!expires || Number.isNaN(expires.getTime()) || expires.getTime() <= Date.now()) {
    return NextResponse.json({ error: "Pick an expiry date in the future." }, { status: 400 });
  }
  const link = await createLink(note, expires);
  if (!link)
    return NextResponse.json(
      { error: "SESSION_SECRET is not set, so no link can be made." },
      { status: 503 },
    );
  return NextResponse.json({ link });
}
