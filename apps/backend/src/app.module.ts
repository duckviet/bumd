import { Module } from "@nestjs/common";
import { CatalogModule } from "./catalog/catalog.module.js";
import { VersionsModule } from "./versions/versions.module.js";
import { GithubModule } from "./github/github.module.js";
import { TestWorkflowsModule } from "./test-workflows/test-workflows.module.js";
import { HealthModule } from "./health/health.module.js";

@Module({
  imports: [HealthModule, VersionsModule, CatalogModule, GithubModule, TestWorkflowsModule],
})
export class AppModule {}
