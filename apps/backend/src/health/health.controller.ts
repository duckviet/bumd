import { Controller, Get, HttpException, type OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";

/** Liveness plus a database round trip, for load balancers and container health checks. */
@Controller("health")
export class HealthController implements OnModuleDestroy {
  private pool: Pool | null = null;

  @Get()
  public async check(): Promise<{ readonly status: "ok" }> {
    try {
      await this.database().query("SELECT 1");
    } catch {
      // The reason stays out of the response: it can carry hostnames or connection details.
      throw new HttpException({ status: "unavailable", checks: { database: "down" } }, 503);
    }
    return { status: "ok" };
  }

  public async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }

  private database(): Pool {
    this.pool ??= new Pool({
      connectionString: process.env["DATABASE_URL"] ?? "postgresql://bumd:bumd@localhost:5436/bumd",
      connectionTimeoutMillis: 2_000,
      max: 1,
    });
    return this.pool;
  }
}
