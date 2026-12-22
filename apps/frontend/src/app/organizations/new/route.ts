import { redirect } from "next/navigation";
import { DashboardManagementError, dashboardCreateOrganization } from "@/shared/api/dashboard-management-client";
import { requireUserSession } from "@/shared/auth/session";

// Lives outside /app so it can never collide with an organization slug under /app/[org].
export async function POST(request: Request): Promise<Response> {
  await requireUserSession("/app");
  const form = await request.formData();
  const name = form.get("name");
  const slug = form.get("slug");
  let organizationSlug: string;
  try {
    ({ organizationSlug } = await dashboardCreateOrganization({
      name: typeof name === "string" ? name : "",
      slug: typeof slug === "string" ? slug.trim().toLowerCase() : "",
    }));
  } catch (error) {
    if (error instanceof DashboardManagementError && (error.statusCode === 400 || error.statusCode === 409)) {
      redirect(`/app?orgError=${error.statusCode === 409 ? "taken" : "invalid"}`);
    }
    throw error;
  }
  redirect(`/app/${encodeURIComponent(organizationSlug)}`);
}
