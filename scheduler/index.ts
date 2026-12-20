interface SchedulerEnv {
  SUPABASE_WORKER_TICK_URL: string;
  GMIB_INTERNAL_SECRET: string;
}

interface ScheduledControllerLike {
  cron: string;
  scheduledTime: number;
}

export default {
  async scheduled(controller: ScheduledControllerLike, env: SchedulerEnv): Promise<void> {
    if (!env.SUPABASE_WORKER_TICK_URL) {
      throw new Error("SUPABASE_WORKER_TICK_URL is not configured");
    }
    if (!env.GMIB_INTERNAL_SECRET) {
      throw new Error("GMIB_INTERNAL_SECRET is not configured");
    }

    const response = await fetch(env.SUPABASE_WORKER_TICK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-gmib-internal-secret": env.GMIB_INTERNAL_SECRET,
      },
      body: "{}",
      signal: AbortSignal.timeout(120_000),
    });

    if (!response.ok) {
      // Do not log response bodies or request headers; they may contain sensitive data.
      throw new Error("GMIB worker-tick returned HTTP " + response.status);
    }

    let payload: Record<string, unknown>;
    try {
      payload = await response.json() as Record<string, unknown>;
    } catch {
      throw new Error("GMIB worker-tick returned a non-JSON response");
    }

    if (payload.ok === false) {
      throw new Error("GMIB worker-tick reported a failed scheduled run");
    }

    console.log(JSON.stringify({
      event: "gmib-scheduled-tick",
      cron: controller.cron,
      scheduledAt: new Date(controller.scheduledTime).toISOString(),
      status: response.status,
      claimed: payload.claimed ?? 0,
      sent: payload.sent ?? 0,
      failed: payload.failed ?? 0,
      skipped: payload.skipped ?? null,
    }));
  },
};
