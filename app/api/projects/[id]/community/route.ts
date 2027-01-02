import { fromOurPages } from "@/lib/account/session";
import { currentUser } from "@/lib/account/users";
import { setCommunity } from "@/lib/applications";
import { withinHourlyLimit } from "@/lib/rate-limit";

const refuse = (status: number, error: string) => Response.json({ error }, { status });

/** A maintainer sets or clears where contributors can talk to them. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!fromOurPages(request)) return refuse(403, "That request did not come from this site.");
  const user = await currentUser();
  if (!user) return refuse(401, "Not signed in.");
  if (!(await withinHourlyLimit(request.headers, "account-write"))) {
    return refuse(429, "Too many changes in one hour. Try again later.");
  }
  const result = await setCommunity(
    user,
    (await params).id,
    await request.json().catch(() => null),
  );
  return result.ok
    ? Response.json({ ok: true, url: result.url })
    : refuse(result.status, result.error);
}
