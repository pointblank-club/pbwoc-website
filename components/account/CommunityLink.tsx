import { joinLabel, type Community } from "@/lib/community";

/** The link to a project's chat or forum, named after the app it is on. */
export default function CommunityLink({
  community,
  button = false,
}: {
  community: Community | null;
  button?: boolean;
}) {
  if (!community) return null;
  return (
    <a
      href={community.url}
      target="_blank"
      rel="noopener noreferrer"
      className={button ? "btn btn-line" : "project-community"}
    >
      {joinLabel(community)}
    </a>
  );
}
