"use client";

import { useEffect, useRef } from "react";
import { bareUrl } from "@/lib/links";
import type { Project } from "@/lib/projects";
import DocumentsAsked from "./DocumentsAsked";
import MaintainerLine from "./MaintainerLine";
import ProjectLogo from "./ProjectLogo";

export default function ProjectDialog({
  project,
  action,
  showDocuments,
  onClose,
}: {
  project: Project;
  action: React.ReactNode;
  showDocuments: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closer = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    // Start on the close button, not on the first link in the box.
    closer.current?.focus();
  }, []);

  const close = () => dialog.current?.close();

  return (
    <dialog
      ref={dialog}
      className="project-dialog"
      aria-labelledby="project-dialog-title"
      // A click on the dimmed page around the box closes it.
      onClick={(event) => event.target === dialog.current && close()}
      // React also passes on the close of a dialog inside this one, such as the apply box.
      onClose={(event) => event.target === dialog.current && onClose()}
    >
      <div className="project-dialog-inner">
        <div className="project-head">
          <ProjectLogo name={project.name} src={project.logo} />
          <div className="project-title">
            <h2 id="project-dialog-title">{project.name}</h2>
            <p className="project-links">
              <a href={project.repoUrl} target="_blank" rel="noopener noreferrer">
                {bareUrl(project.repoUrl)}
              </a>
              {project.projectUrl && (
                <a href={project.projectUrl} target="_blank" rel="noopener noreferrer">
                  {bareUrl(project.projectUrl)}
                </a>
              )}
            </p>
          </div>
          <button
            type="button"
            className="project-dialog-x"
            onClick={close}
            aria-label="Close"
            ref={closer}
          >
            ✕
          </button>
        </div>

        <p className="project-text">{project.description}</p>
        {project.wants && (
          <>
            <h3>What the maintainer wants from this winter</h3>
            <p className="project-text">{project.wants}</p>
          </>
        )}
        {showDocuments && <DocumentsAsked documents={project.documents} />}
        <MaintainerLine project={project} />

        <div className="project-dialog-actions">
          {action && <div>{action}</div>}
          <a
            href={project.repoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-line"
          >
            Open the repository
          </a>
        </div>
      </div>
    </dialog>
  );
}
