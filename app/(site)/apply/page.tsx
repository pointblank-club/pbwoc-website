import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import ApplyForm from "@/components/ApplyForm";
import SignOutButton from "@/components/account/SignOutButton";
import PreapprovedForm from "@/components/PreapprovedForm";
import PreapprovedSignIn from "@/components/PreapprovedSignIn";
import Link from "@/components/Link";
import PageShell from "@/components/PageShell";
import { dayOf } from "@/content/timeline";
import { currentUser, profileDone } from "@/lib/account/users";
import {
  checkKey,
  draftId,
  loadDraft,
  preapprovedOpen,
  signedInOwner,
  STOPPED,
} from "@/lib/preapproved";
import { registrationOpen } from "@/lib/program";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta("/apply");

// Rendered on every visit, so the form is gone the second registration closes and not up
// to an hour later.
export const dynamic = "force-dynamic";

export default async function ApplyPage({
  searchParams,
}: {
  searchParams: Promise<{ key?: string | string[] }>;
}) {
  const key = (await searchParams).key;
  const token = Array.isArray(key) ? key[0] : key;
  // A pre-approved link opens the form whatever the date, and skips the review.
  const checked = token ? await checkKey(token) : null;
  if (checked?.ok) {
    // Three steps, in order: sign in, the maintainer profile, then the projects.
    const user = await currentUser();
    const here = `/apply?key=${encodeURIComponent(token!)}`;
    if (user?.preapprovedVia && user.emailVerified && !profileDone(user)) {
      redirect(`/welcome?next=${encodeURIComponent(here)}`);
    }
    const owner = await signedInOwner();
    return (
      <PageShell
        path="/apply"
        title="Add your projects"
        lede="Every project you add here goes straight onto the PBWoC project list. Your answers are saved as you type, so you can leave and come back to this same link at any time."
        prose={false}
      >
        {/* The key is in the address: never pass it on to the sites linked from this page. */}
        <meta name="referrer" content="no-referrer" />
        <meta name="robots" content="noindex, nofollow" />
        {owner ? (
          <>
            <p className="pre-who">
              Adding projects as <b>{owner.name}</b> ({owner.email}).{" "}
              <Link href="/dashboard/account">Edit your profile</Link> or <SignOutButton quiet />
            </p>
            <PreapprovedForm
              token={token!}
              initial={await loadDraft(draftId(checked.link.id, owner.uid))}
              starter={randomBytes(8).toString("hex")}
              open={preapprovedOpen()}
              closes={dayOf("contributions", "end")}
            />
          </>
        ) : (
          <PreapprovedSignIn token={token!} signedInAs={user?.email ?? null} />
        )}
      </PageShell>
    );
  }

  if (!registrationOpen()) {
    return (
      <PageShell
        path="/apply"
        title="Registration has closed"
        lede={`Maintainer registration for this edition closed on ${dayOf("closes")}. Every project that registered gets a reply from a person.`}
      >
        {checked && !checked.ok && STOPPED[checked.reason] && (
          <section>
            <h2>About your link</h2>
            <p>
              {STOPPED[checked.reason]} If you were sent it to add projects,{" "}
              <Link href="/contact">write to us</Link> and we will sort it out. Anything you had
              already typed is kept.
            </p>
          </section>
        )}
        <section>
          <h2>If you registered a project</h2>
          <p>
            We write to every maintainer, accepted or not. An acceptance email carries your personal
            sign-in link. If you have already used it, <Link href="/signin">sign in</Link> to see
            who applies to your project.
          </p>
        </section>
        <section>
          <h2>If you missed it</h2>
          <p>
            We would still like to hear about your project for a later edition.{" "}
            <Link href="/contact">Write to us</Link>.
          </p>
        </section>
      </PageShell>
    );
  }

  return (
    <PageShell
      path="/apply"
      title="Register a project"
      lede="A person reads every one of these and replies to it. Projects are checked against the bar we published, and Point Blank repositories go through this same form."
      prose={false}
    >
      <p className="form-intro">
        Not sure your project is ready? Read <Link href="/rules">what it has to clear</Link>.
      </p>
      <ApplyForm />
    </PageShell>
  );
}
