import { redirect } from "next/navigation";
import ProjectLogo from "@/components/account/ProjectLogo";
import Link from "@/components/Link";
import { isMaintainer, requireMember } from "@/lib/account/users";
import { countApplicants } from "@/lib/applications";
import { projectsOf } from "@/lib/projects";

/** A maintainer's own projects, with how many people have applied to each. */
export default async function Maintain() {
  const user = await requireMember("/dashboard/maintain");
  const projects = user.emailVerified ? await projectsOf(user.email) : [];
  if (projects.length === 0) {
    // A contributor has nothing here: their own dashboard is the place for them. A maintainer
    // whose project is no longer on the list is told so, and not sent round in a circle.
    if (!isMaintainer(user)) redirect("/dashboard");
    return (
      <p className="dash-empty">
        No accepted project is registered to {user.email} at the moment. If that looks wrong, write
        to us.
      </p>
    );
  }
  const counts = await countApplicants(projects.map((project) => project.id));
  const noCommunity = projects.filter((project) => !project.community);

  return (
    <>
      <p className="dash-lead">
        Open a project to read who applied and what they wrote. Contributors are not told who was
        selected until the announcement.
      </p>
      {noCommunity.length > 0 && (
        <p className="community-nudge">
          New: you can add a link to your Discord, Slack, Telegram or forum, so contributors can
          talk to you. It shows on your project.{" "}
          <Link href={`/dashboard/maintain/${noCommunity[0].id}/community`}>
            Add a community link{noCommunity.length > 1 ? ` to ${noCommunity[0].name}` : ""}
          </Link>
        </p>
      )}
      <ul className="maintain-list">
        {projects.map((project) => {
          const n = counts.get(project.id) ?? 0;
          return (
            <li key={project.id}>
              <Link href={`/dashboard/maintain/${project.id}`}>
                <ProjectLogo name={project.name} src={project.logo} />
                <b>{project.name}</b>
                <span>
                  {n} {n === 1 ? "applicant" : "applicants"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
