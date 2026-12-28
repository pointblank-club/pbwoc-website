import { githubPath } from "@/lib/links";
import type { Project } from "@/lib/projects";
import DocumentsAsked from "./DocumentsAsked";
import ProjectLogo from "./ProjectLogo";

export default function ProjectTile({
  project,
  action,
  showDocuments,
  onOpen,
}: {
  project: Project;
  action?: React.ReactNode;
  showDocuments: boolean;
  onOpen: () => void;
}) {
  return (
    <li id={project.id} className="project-tile">
      <div className="project-tile-head">
        <ProjectLogo name={project.name} src={project.logo} />
        <div>
          <h2>{project.name}</h2>
          <p>{githubPath(project.repoUrl)}</p>
        </div>
      </div>
      <p className="project-tile-text">{project.description}</p>
      {showDocuments && <DocumentsAsked documents={project.documents} />}
      <div className="project-tile-foot">
        <button
          type="button"
          className="project-tile-more"
          aria-haspopup="dialog"
          aria-label={`See more about ${project.name}`}
          onClick={onOpen}
        >
          See more
        </button>
        {action && <div className="project-tile-action">{action}</div>}
      </div>
    </li>
  );
}
