import { checkKey, checkRepo, signedInOwner } from "@/lib/preapproved";
import { withinHourlyLimit } from "@/lib/rate-limit";

/** Looks a repository up while the form is being filled. Never blocks a submission. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const checked = await checkKey(params.get("key"));
  if (!checked.ok || !(await signedInOwner())) {
    return Response.json({ error: "Not found." }, { status: 403 });
  }
  if (!(await withinHourlyLimit(request.headers, "preapproved"))) {
    return Response.json({ state: "unknown", message: "Could not check just now." });
  }
  return Response.json(await checkRepo(params.get("repo")));
}
