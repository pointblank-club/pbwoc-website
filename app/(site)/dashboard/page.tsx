import { redirect } from "next/navigation";
import { ApplyButton } from "@/components/account/ApplicationActions";
import ProjectGrid from "@/components/account/ProjectGrid";
import Link from "@/components/Link";
import { dayOf } from "@/content/timeline";
import { isMaintainer, requireMember } from "@/lib/account/users";
import { applicationsOf } from "@/lib/applications";
import {
  applicationsNotYet,
  applicationsOpen,
  MAX_APPLICATIONS,
  projectsVisible,
} from "@/lib/program";
import { listProjects, type Project } from "@/lib/projects";
import WrongLink from "@/components/account/WrongLink";

/** The Projects tab: every project taking part, and a way to apply to each. */
export default async function DashboardProjects() {
  const user = await requireMember("/dashboard");
  // A maintainer's home is the projects they maintain.
  if (isMaintainer(user)) redirect("/dashboard/maintain");

  if (!projectsVisible()) {
    return (
      <div className="dash-note">
        <h2>Projects are announced on {dayOf("announced")}</h2>
        <p>
          From that day you can look through them here and apply. Until then, read{" "}
          <Link href="/contributors">how contributors get in</Link> and the{" "}
          <Link href="/rules">rules</Link>.
        </p>
      </div>
    );
  }

  const [projects, every] = await Promise.all([listProjects(), applicationsOf(user._id)]);
  // An application to a project that has since left the list does not use up a place.
  const mine = every.filter((application) =>
    projects.some((project) => project.id === application.projectId),
  );
  const applied = new Set(mine.map((application) => application.projectId));
  const open = applicationsOpen();
  const full = mine.length >= MAX_APPLICATIONS;

  function actionFor({ id, name }: Project) {
    if (applied.has(id)) {
      return (
        <Link href="/dashboard/mine" className="dash-applied">
          Applied
        </Link>
      );
    }
    if (!open) return null;
    if (full) return <span className="dash-muted">Limit reached</span>;
    return <ApplyButton projectId={id} name={name} limit={MAX_APPLICATIONS} />;
  }
  const actions = Object.fromEntries(projects.map((project) => [project.id, actionFor(project)]));

  return (
    <>
      <WrongLink user={user} />
      <p className="dash-lead">
        {open
          ? `You have applied to ${mine.length} of the ${MAX_APPLICATIONS} projects you can. Everything a project asks for is due by ${dayOf("contributions", "end")}.`
          : applicationsNotYet()
            ? "Read the projects now. Applying opens with the contribution window, at noon on 14 December, India time."
            : "Applications are closed. The contribution window has ended."}
      </p>
      {projects.length === 0 && <p className="dash-empty">No projects have been listed yet.</p>}
      {projects.length > 0 && <ProjectGrid projects={projects} actions={actions} />}
    </>
  );
}
