import { redirect } from "next/navigation";
import { parseOpenApiDocument } from "@/entities/openapi";
import { fetchLatestReadyVersion, fetchPortalDocForViewer } from "@/shared/api/portal-client";
import { hasPortalAccess } from "@/shared/auth/session";
import { EmptyState } from "@/shared/ui/empty-state";
import { DocRenderer } from "@/widgets/doc-renderer";

type PageProps = {
  readonly params: Promise<{
    readonly org: string;
    readonly doc: string;
  }>;
};

export async function DocPortalPage({ params }: PageProps): Promise<React.ReactElement> {
  const { org, doc } = await params;
  const portalDoc = await fetchPortalDocForViewer({ orgSlug: org, docSlug: doc }, `/${org}/${doc}`);
  if (portalDoc.visibility === "private" && !(await hasPortalAccess(org))) {
    redirect("/login");
  }
  const version = await fetchLatestReadyVersion({
    orgSlug: org,
    docSlug: doc,
    branchSlug: portalDoc.defaultBranchSlug,
  });
  if (version === null) {
    return <EmptyState title="No ready version" detail="This documentation portal has no published ready version yet." />;
  }
  return (
    <DocRenderer
      branchSlug={version.branchSlug}
      docSlug={doc}
      document={parseOpenApiDocument(version.spec)}
      orgSlug={org}
      versionId={version.id}
    />
  );
}
