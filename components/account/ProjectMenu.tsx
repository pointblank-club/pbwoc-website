import Link from "@/components/Link";

/** What a maintainer does with a project: read applicants, say what to send, and where to talk. */
export default function ProjectMenu({
  projectId,
  current,
}: {
  projectId: string;
  current: "applicants" | "form" | "community";
}) {
  const items = [
    { key: "applicants", href: `/dashboard/maintain/${projectId}`, label: "Applicants" },
    { key: "form", href: `/dashboard/maintain/${projectId}/form`, label: "What applicants upload" },
    {
      key: "community",
      href: `/dashboard/maintain/${projectId}/community`,
      label: "Community link",
    },
  ];
  return (
    <nav className="project-menu" aria-label="This project">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.key === current ? "page" : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
