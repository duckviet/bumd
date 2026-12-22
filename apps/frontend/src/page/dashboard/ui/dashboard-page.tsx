import { requireUserSession } from "@/shared/auth/session";

const orgErrors: Readonly<Record<string, string>> = {
  taken: "That slug is already taken. Pick another one.",
  invalid: "Use a name and a slug of lowercase letters, digits and single dashes (2–64 characters).",
};

export async function DashboardPage({ searchParams }: { readonly searchParams: Promise<{ readonly orgError?: string }> }): Promise<React.ReactElement> {
  const session = await requireUserSession("/app");
  const { orgError } = await searchParams;
  const orgErrorMessage = orgError === undefined ? undefined : orgErrors[orgError];
  return (
    <main className="min-h-[100dvh] bg-fog text-carbon">
      <div className="rounded-lg border border-chalk bg-paper p-5   max-w-lg mx-auto">
        <div className="mb-6">
          <span className="text-xs uppercase tracking-wider font-semibold text-signal-orange">ventriloc</span>
          <h1 className="text-4xl mt-1">Dashboard</h1>
          <p className="text-sm text-slate mt-1">{session.email}</p>
        </div>
        
        <h2 className="text-xl font-semibold mb-3">Your Organizations</h2>
        <nav className="flex flex-col gap-2 mb-8">
          {session.memberships.map((membership) => (
            <a 
              href={`/app/${membership.organizationSlug}`} 
              key={membership.organizationSlug}
              className="flex items-center justify-between p-4 bg-fog hover:bg-chalk border border-chalk rounded-lg transition-all font-medium text-carbon"
            >
              <span>{membership.organizationSlug}</span>
              <span className="text-xs text-slate uppercase bg-white px-2.5 py-1 rounded-full border border-chalk font-semibold">{membership.role}</span>
            </a>
          ))}
        </nav>

        <h2 className="text-xl font-semibold mb-3">Create an organization</h2>
        <form action="/organizations/new" method="post" className="flex flex-col gap-3 mb-8">
          {orgErrorMessage === undefined ? null : (
            <p role="alert" className="text-sm text-signal-orange">{orgErrorMessage}</p>
          )}
          <label className="flex flex-col gap-1 text-sm font-medium">
            Name
            <input name="name" required maxLength={100} className="rounded-lg border border-chalk bg-paper px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Slug
            <input name="slug" required minLength={2} maxLength={64} pattern="[a-z0-9]+(-[a-z0-9]+)*" aria-describedby="org-slug-hint" className="rounded-lg border border-chalk bg-paper px-3 py-2" />
            <span id="org-slug-hint" className="text-xs text-slate font-normal">Used in URLs, e.g. acme-payments</span>
          </label>
          <button type="submit">Create organization</button>
        </form>

        <form action="/logout" method="post" className="border-t border-chalk pt-6">
          <button type="submit" className="border-carbon bg-transparent text-carbon hover:bg-chalk w-full">Log out</button>
        </form>
      </div>
    </main>
  );
}
