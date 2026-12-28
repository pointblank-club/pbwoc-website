import type { ProjectDocument } from "@/lib/file-rules";

export default function DocumentsAsked({ documents }: { documents: ProjectDocument[] }) {
  const names = documents
    .map(({ label, required }) => label.toLowerCase() + (required ? "" : " (optional)"))
    .join(", ");
  return <p className="project-asks">{`Asks for ${names}`}</p>;
}
