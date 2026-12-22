import { Controller, Get, Inject, Param, Query, UseGuards } from "@nestjs/common";
import { DocReadAccessGuard } from "../auth/doc-read-access.guard.js";
import type { SearchIndex } from "./search-types.js";
import { SEARCH_INDEX } from "./search-types.js";

@Controller("v1/orgs/:orgSlug/docs/:docSlug/search")
@UseGuards(DocReadAccessGuard)
export class SearchController {
  public constructor(@Inject(SEARCH_INDEX) private readonly searchIndex: SearchIndex) {}

  @Get()
  public async search(
    @Param("orgSlug") orgSlug: string,
    @Param("docSlug") docSlug: string,
    @Query("q") q: string | undefined,
    @Query("branchSlug") branchSlug: string | undefined,
    @Query("versionId") versionId: string | undefined,
  ): Promise<unknown> {
    return this.searchIndex.search({
      organizationId: orgSlug,
      docId: docSlug,
      query: q ?? "",
      ...(branchSlug === undefined ? {} : { branchId: branchSlug }),
      ...(versionId === undefined ? {} : { versionId }),
    });
  }
}
