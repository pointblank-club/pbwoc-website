import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { revokeLink } from "@/lib/preapproved";

/** Switches a pre-approved link off. Projects already added through it stay. */
export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const ok = await revokeLink((await params).id);
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "That link was not found or is already off." }, { status: 404 });
}
