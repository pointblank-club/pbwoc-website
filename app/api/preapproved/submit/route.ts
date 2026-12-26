import { checkKey, signedInOwner, submitDraft } from "@/lib/preapproved";
import { withinHourlyLimit } from "@/lib/rate-limit";

// Saving many projects at once can take a few seconds.
export const maxDuration = 60;

/** Puts the saved draft's projects on the list. Safe to press again. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const checked = await checkKey(body?.key);
  if (!checked.ok) {
    return Response.json(
      { error: "This link has stopped working. Write to contact@pointblank.club.", stopped: true },
      { status: 403 },
    );
  }
  const owner = await signedInOwner();
  if (!owner) {
    return Response.json(
      {
        error: "You are no longer signed in. Refresh this page and sign in again.",
        stopped: true,
      },
      { status: 403 },
    );
  }
  if (!(await withinHourlyLimit(request.headers, "preapproved"))) {
    return Response.json({ error: "Too many tries in one hour. Try again soon." }, { status: 429 });
  }
  try {
    const result = await submitDraft(checked.link, owner);
    if (!result.ok) {
      return Response.json(
        { error: result.error, problems: result.problems ?? [] },
        { status: result.status },
      );
    }
    return Response.json(result);
  } catch (error) {
    console.error("[pbwoc] a pre-approved submit failed", error);
    return Response.json(
      { error: "Something went wrong on our side. Everything is saved; press Submit again." },
      { status: 500 },
    );
  }
}
