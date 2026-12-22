import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { dashboardAuthHttpException } from "./dashboard-auth-errors.js";
import { principalFrom } from "./dashboard-auth.controller.js";
import { DashboardAuthService } from "./dashboard-auth.service.js";
import type { DashboardSessionRequest } from "./dashboard-session-request.js";
import { DashboardSessionGuard } from "./dashboard-session.guard.js";

const createOrganizationSchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().min(2).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
});

// shortcut: dashboard sessions only; API tokens are bound to one org already, add token support if the CLI needs it.
@Controller("v1/orgs")
@UseGuards(DashboardSessionGuard)
export class OrganizationsController {
  public constructor(private readonly dashboardAuth: DashboardAuthService) {}

  @Get()
  public async list(@Req() request: DashboardSessionRequest): Promise<unknown> {
    return { organizations: await this.dashboardAuth.organizations(principalFrom(request)) };
  }

  @Post()
  @HttpCode(201)
  public async create(@Req() request: DashboardSessionRequest, @Body() body: unknown): Promise<unknown> {
    const parsed = createOrganizationSchema.safeParse(body);
    if (!parsed.success) {
      throw dashboardAuthHttpException({ code: "validation_failed", message: "Organization request is malformed", statusCode: 400 });
    }
    const created = await this.dashboardAuth.createOrganization(principalFrom(request), parsed.data);
    if (created === null) {
      throw dashboardAuthHttpException({ code: "duplicate_resource", message: "Organization slug is already taken", statusCode: 409 });
    }
    return created;
  }
}
