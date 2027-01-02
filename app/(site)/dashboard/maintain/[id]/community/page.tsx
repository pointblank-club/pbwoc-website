import { notFound } from "next/navigation";
import CommunityEditor from "@/components/account/CommunityEditor";
import ProjectLogo from "@/components/account/ProjectLogo";
import ProjectMenu from "@/components/account/ProjectMenu";
import Link from "@/components/Link";
import { requireMember } from "@/lib/account/users";
import { projectsOf } from "@/lib/projects";

/** Where a maintainer gives the link contributors use to talk to them. */
export default async function CommunityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireMember(`/dashboard/maintain/${id}/community`);
  const project = (user.emailVerified ? await projectsOf(user.email) : []).find((p) => p.id === id);
  if (!project) notFound();

  return (
    <>
      <p className="dash-back">
        <Link href="/dashboard/maintain">All my projects</Link>
      </p>
      <h2 className="dash-title dash-title-logo">
        <ProjectLogo name={project.name} src={project.logo} />
        {project.name}
      </h2>
      <ProjectMenu projectId={project.id} current="community" />
      <CommunityEditor projectId={project.id} url={project.community?.url ?? null} />
    </>
  );
}
