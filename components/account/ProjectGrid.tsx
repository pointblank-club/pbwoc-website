"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "@/components/Link";
import type { Project } from "@/lib/projects";
import ProjectDialog from "./ProjectDialog";
import ProjectTile from "./ProjectTile";

const searchable = (project: Project) =>
  [
    project.name,
    project.description,
    project.wants,
    project.repoUrl,
    project.maintainerName,
    ...project.maintainers,
  ]
    .join(" ")
    .toLowerCase();

/**
 * Every project as a short card that opens the rest in a box. A link ending in #id, as the
 * home page makes, opens that project. `actions` holds what a signed-in contributor can do
 * with each project, by id; without it, visitors are asked to sign in.
 */
export default function ProjectGrid({
  projects,
  actions,
}: {
  projects: Project[];
  actions?: Record<string, React.ReactNode>;
}) {
  const [open, setOpen] = useState<Project | null>(null);
  const [query, setQuery] = useState("");
  const signedIn = actions !== undefined;

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return projects;
    return projects.filter((project) => {
      const text = searchable(project);
      return words.every((word) => text.includes(word));
    });
  }, [projects, query]);

  useEffect(() => {
    const fromAddress = () => {
      const found = projects.find((project) => project.id === window.location.hash.slice(1));
      if (found) setOpen(found);
    };
    fromAddress();
    window.addEventListener("hashchange", fromAddress);
    return () => window.removeEventListener("hashchange", fromAddress);
  }, [projects]);

  function closed() {
    setOpen(null);
    // Leaves the address without the #id, so closing and reloading does not reopen it.
    if (window.location.hash) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }

  return (
    <>
      <div className="project-search">
        <label htmlFor="project-search" className="sr-only">
          Search the projects
        </label>
        <input
          id="project-search"
          type="search"
          className="field-input"
          placeholder="Search the projects"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
        />
        <p aria-live="polite">
          {query.trim()
            ? `${shown.length} of ${projects.length} projects`
            : `${projects.length} projects`}
        </p>
      </div>

      {projects.length > 0 && shown.length === 0 && (
        <p className="dash-empty">
          No project matches that.{" "}
          <button type="button" className="project-search-clear" onClick={() => setQuery("")}>
            Clear the search
          </button>
        </p>
      )}

      <ul className="project-grid">
        {shown.map((project) => (
          <ProjectTile
            key={project.id}
            project={project}
            action={actions?.[project.id]}
            showDocuments={signedIn}
            onOpen={() => setOpen(project)}
          />
        ))}
      </ul>

      {open && (
        <ProjectDialog
          key={open.id}
          project={open}
          action={
            signedIn ? (
              actions[open.id]
            ) : (
              <Link href="/signin?next=/dashboard" className="btn btn-solid">
                Sign in to apply
              </Link>
            )
          }
          showDocuments={signedIn}
          onClose={closed}
        />
      )}
    </>
  );
}
