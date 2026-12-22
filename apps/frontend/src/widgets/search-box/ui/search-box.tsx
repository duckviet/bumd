"use client";

import { useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import type { SearchResponse } from "@/shared/api/portal-client";

export function SearchBox({
  orgSlug,
  docSlug,
  branchSlug,
  versionId,
  onSelectOperation,
}: {
  readonly orgSlug: string;
  readonly docSlug: string;
  readonly branchSlug: string;
  readonly versionId: string;
  readonly onSelectOperation: (operationId: string) => void;
}): React.ReactElement {
  const [search, setSearch] = useState<SearchState>({ kind: "idle" });
  const resultsRef = useRef<HTMLUListElement>(null);

  async function run(query: string): Promise<void> {
    setSearch({ kind: "loading", query });
    try {
      const response = await fetch(
        `/api/search?orgSlug=${encodeURIComponent(orgSlug)}&docSlug=${encodeURIComponent(docSlug)}&branchSlug=${encodeURIComponent(branchSlug)}&versionId=${encodeURIComponent(versionId)}&q=${encodeURIComponent(query)}`,
      );
      if (!response.ok) throw new Error(`search failed with HTTP ${response.status}`);
      const body: SearchResponse = await response.json();
      setSearch({ kind: "done", query, results: body });
    } catch {
      setSearch({ kind: "error", query });
    }
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void run(stringValue(new FormData(event.currentTarget).get("q")).trim());
  }

  function focusFirstResult(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key !== "ArrowDown") return;
    const first = resultsRef.current?.querySelector("a");
    if (first) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <section className="border-b border-chalk bg-paper/50 px-8 py-5 max-w-7xl mx-auto" data-testid="doc-search">
      <form action="/api/search" onSubmit={submit} role="search">
        <input name="orgSlug" type="hidden" value={orgSlug} />
        <input name="docSlug" type="hidden" value={docSlug} />
        <input name="branchSlug" type="hidden" value={branchSlug} />
        <input name="versionId" type="hidden" value={versionId} />
        <label className="block text-xs font-semibold uppercase tracking-[0.2em] text-slate font-inter" htmlFor="doc-search-query">
          Search
        </label>
        <div className="mt-2 flex gap-3">
          <input
            className="min-w-0 flex-1 rounded-lg border border-chalk bg-white px-4 py-2 text-sm focus:border-signal-orange outline-none transition-colors"
            id="doc-search-query"
            name="q"
            placeholder="Search operationId, path, tag..."
            type="search"
            onKeyDown={focusFirstResult}
          />
          <button className="rounded-full bg-carbon px-6 py-2 text-sm font-semibold text-white hover:bg-graphite transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait" type="submit" disabled={search.kind === "loading"}>
            {search.kind === "loading" ? "Searching…" : "Search"}
          </button>
        </div>
      </form>
      <div aria-live="polite" className="text-sm text-slate">
        {search.kind === "loading" ? <p className="mt-4">Searching…</p> : null}
        {search.kind === "done" && search.results.hits.length === 0 ? (
          <p className="mt-4">No operations match “{search.query}”.</p>
        ) : null}
      </div>
      {search.kind === "error" ? (
        <div role="alert" className="mt-4 flex items-center gap-3 text-sm text-carbon">
          <span>Search is unavailable right now.</span>
          <button type="button" className="rounded-full border border-chalk px-4 py-1 text-sm font-semibold hover:bg-chalk cursor-pointer" onClick={() => void run(search.query)}>
            Retry
          </button>
        </div>
      ) : null}
      {search.kind === "done" && search.results.hits.length > 0 ? (
        <SearchResults results={search.results} onSelect={onSelectOperation} listRef={resultsRef} />
      ) : null}
    </section>
  );
}

export function SearchResults({
  results,
  onSelect,
  listRef,
}: {
  readonly results: SearchResponse;
  readonly onSelect: (operationId: string) => void;
  readonly listRef?: React.Ref<HTMLUListElement>;
}): React.ReactElement {
  return (
    <ul ref={listRef} onKeyDown={moveFocusBetweenResults} aria-label="Search results" className="mt-4 space-y-2.5 bg-fog p-4 rounded-lg border border-chalk">
      {results.hits.map((hit) => (
        <li key={`${hit.method}:${hit.path}`} className="flex items-center gap-2">
          <span className="rounded bg-carbon px-2 py-0.5 font-mono text-[10px] text-white uppercase">{hit.method}</span>
          <a
            className="text-sm font-medium text-signal-orange hover:underline cursor-pointer"
            onClick={(e) => {
              e.preventDefault();
              onSelect(hit.operationId);
              const element = document.getElementById(`operation-${hit.operationId}`);
              if (element) {
                element.scrollIntoView({ behavior: "smooth" });
              }
            }}
            href={`#operation-${hit.operationId}`}
          >
            {hit.operationId} <span className="text-xs text-slate font-mono font-normal">({hit.path})</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function stringValue(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

type SearchState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading"; readonly query: string }
  | { readonly kind: "done"; readonly query: string; readonly results: SearchResponse }
  | { readonly kind: "error"; readonly query: string };

// Arrow keys move between result links; Up from the first result returns to the query input.
function moveFocusBetweenResults(event: KeyboardEvent<HTMLUListElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const links = [...event.currentTarget.querySelectorAll("a")];
  const index = links.findIndex((link) => link === document.activeElement);
  if (index === -1) return;
  event.preventDefault();
  const next = event.key === "ArrowDown" ? links[index + 1] : links[index - 1];
  if (next) next.focus();
  else if (event.key === "ArrowUp") document.getElementById("doc-search-query")?.focus();
}
