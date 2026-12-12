import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { PrismaService } from "../common/prisma.service.js";

/**
 * Minimal, production-safe job scheduling foundation.
 *
 * A single 60s tick evaluates a registry of jobs; each job declares its own
 * interval. Every execution is persisted to PlatformJobRun (real history).
 * Jobs have genuine business value (trial expiration, stale session cleanup).
 *
 * Distributed coordination (WP-SaaS-11):
 *   Railway and other multi-instance hosts may run several copies of the API.
 *   To prevent the same job executing concurrently on multiple instances,
 *   each tick acquires a PostgreSQL session-level advisory lock (`pg_try_advisory_lock`)
 *   keyed by a stable hash of the job key before running. If another instance
 *   already holds the lock, this instance skips the job for this tick. Session-level
 *   locks are released automatically when the database session ends, so a crashed
 *   instance cannot hold a job hostage indefinitely. No Redis or external queue is
 *   introduced — the existing PostgreSQL database is the coordination substrate.
 */

export interface JobResult {
  processed: number;
}

interface JobDef {
  key: string;
  name: string;
  everySec: number;
  run: () => Promise<JobResult>;
}

export interface JobStatus {
  key: string;
  name: string;
  everySec: number;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: string | null;
  totalRuns: number;
  lockedBy?: string | null;
}

const ADVISORY_LOCK_NAMESPACE = 1_000_000;

function jobKeyToLockInt32(key: string): number {
  // FNV-1a 32-bit hash, folded into a positive int32 advisory-lock id.
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const id = ADVISORY_LOCK_NAMESPACE + (hash % 2_000_000_000);
  return id;
}

@Injectable()
export class PlatformJobsService implements OnModuleInit {
  private readonly logger = new Logger("PlatformJobsService");
  private readonly enabled: Record<string, boolean> = {};
  private readonly lastRun: Record<string, number> = {};
  private readonly registry: JobDef[];
  private readonly instanceId: string;

  constructor(private readonly prisma: PrismaService) {
    this.instanceId = `inst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.registry = [
      {
        key: "trial_expiration",
        name: "Trial Expiration Processing",
        everySec: 3600,
        run: async () => {
          const res = await this.prisma.trialClaim.updateMany({
            where: { status: "ACTIVE", expiresAt: { lt: new Date() } },
            data: { status: "EXPIRED" },
          });
          return { processed: res.count };
        },
      },
      {
        key: "stale_session_cleanup",
        name: "Stale Session Cleanup",
        everySec: 86400,
        run: async () => {
          const res = await this.prisma.refreshToken.deleteMany({
            where: { expiresAt: { lt: new Date() } },
          });
          return { processed: res.count };
        },
      },
    ];
    for (const j of this.registry) this.enabled[j.key] = true;
  }

  onModuleInit() {
    this.logger.log(`Platform jobs registered (instance ${this.instanceId}): ${this.registry.map((j) => j.key).join(", ")}`);
  }

  /** Try to acquire a session-level advisory lock for the job. Returns false if
   * another instance already holds it (job is in progress elsewhere). */
  private async tryAcquireJobLock(jobKey: string): Promise<boolean> {
    const lockId = jobKeyToLockInt32(jobKey);
    const row = await this.prisma.$queryRawUnsafe<{ result: number }[]>(
      `SELECT pg_try_advisory_lock(${lockId}) AS result`,
    );
    return Number(row[0]?.result) === 1;
  }

  /** Release the session-level advisory lock for the job. Best-effort. */
  private async releaseJobLock(jobKey: string): Promise<void> {
    const lockId = jobKeyToLockInt32(jobKey);
    try {
      await this.prisma.$queryRawUnsafe(`SELECT pg_advisory_unlock(${lockId})`);
    } catch {
      // Lock may already be released (session ended); non-fatal.
    }
  }

  @Interval(60000)
  async tick() {
    const now = Date.now();
    for (const job of this.registry) {
      if (this.enabled[job.key] === false) continue;
      const last = this.lastRun[job.key] ?? 0;
      if (now - last < job.everySec * 1000) continue;

      const acquired = await this.tryAcquireJobLock(job.key);
      if (!acquired) {
        this.logger.log(`Job ${job.key} skipped: lock held by another instance`);
        continue;
      }
      this.lastRun[job.key] = now;
      try {
        await this.execute(job, "SCHEDULER");
      } finally {
        await this.releaseJobLock(job.key);
      }
    }
  }

  setEnabled(key: string, enabled: boolean): boolean {
    if (!(key in this.enabled)) return false;
    this.enabled[key] = enabled;
    return true;
  }

  isEnabled(key: string): boolean {
    return this.enabled[key] !== false;
  }

  async runNow(key: string, triggeredBy: string): Promise<JobResult | null> {
    const job = this.registry.find((j) => j.key === key);
    if (!job) return null;
    const acquired = await this.tryAcquireJobLock(key);
    if (!acquired) throw new Error(`Job ${key} is already running on another instance`);
    try {
      return await this.execute(job, triggeredBy);
    } finally {
      await this.releaseJobLock(key);
    }
  }

  async listStatuses(): Promise<JobStatus[]> {
    const now = Date.now();
    return Promise.all(
      this.registry.map(async (job) => {
        const last = this.lastRun[job.key];
        const lastRun = await this.prisma.platformJobRun.findFirst({
          where: { jobKey: job.key },
          orderBy: { startedAt: "desc" },
          select: { status: true, startedAt: true },
        });
        const totalRuns = await this.prisma.platformJobRun.count({ where: { jobKey: job.key } });
        return {
          key: job.key,
          name: job.name,
          everySec: job.everySec,
          enabled: this.isEnabled(job.key),
          lastRunAt: lastRun?.startedAt?.toISOString() ?? null,
          nextRunAt: this.isEnabled(job.key) ? new Date(now + job.everySec * 1000).toISOString() : null,
          lastStatus: lastRun?.status ?? null,
          totalRuns,
          lockedBy: null,
        };
      }),
    );
  }

  async listRuns(jobKey?: string, limit = 50): Promise<unknown[]> {
    return this.prisma.platformJobRun.findMany({
      where: jobKey ? { jobKey } : {},
      take: Math.min(200, Math.max(1, limit)),
      orderBy: { startedAt: "desc" },
    });
  }

  private async execute(job: JobDef, triggeredBy: string): Promise<JobResult> {
    const started = Date.now();
    const run = await this.prisma.platformJobRun.create({
      data: { jobKey: job.key, jobName: job.name, status: "RUNNING", triggeredBy },
    });
    try {
      const result = await job.run();
      const finished = Date.now();
      await this.prisma.platformJobRun.update({
        where: { id: run.id },
        data: { status: "COMPLETED", finishedAt: new Date(finished), durationMs: finished - started },
      });
      this.logger.log(`Job ${job.key} completed: ${result.processed} processed`);
      return result;
    } catch (e) {
      const finished = Date.now();
      await this.prisma.platformJobRun.update({
        where: { id: run.id },
        data: {
          status: "FAILED",
          finishedAt: new Date(finished),
          durationMs: finished - started,
          errorMessage: e instanceof Error ? e.message : String(e),
        },
      });
      this.logger.error(`Job ${job.key} failed: ${String(e)}`);
      return { processed: 0 };
    }
  }
}
