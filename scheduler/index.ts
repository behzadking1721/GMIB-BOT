interface SchedulerEnv {
  SUPABASE_WORKER_TICK_URL: string;
  NEWS_COLLECTOR_URL: string;
  GMIB_INTERNAL_SECRET: string;
}

interface ScheduledControllerLike {
  cron: string;
  scheduledTime: number;
}

async function postInternal(url: string, secret: string, label: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-gmib-internal-secret": secret,
    },
    body: "{}",
    signal: AbortSignal.timeout(120_000),
  });

  if (!response.ok) {
    throw new Error(`GMIB ${label} returned HTTP ${response.status}`);
  }

  try {
    return await response.json() as Record<string, unknown>;
  } catch {
    throw new Error(`GMIB ${label} returned a non-JSON response`);
  }
}

export default {
  async scheduled(controller: ScheduledControllerLike, env: SchedulerEnv): Promise<void> {
    if (!env.SUPABASE_WORKER_TICK_URL || !env.NEWS_COLLECTOR_URL) {
      throw new Error("GMIB Supabase function URLs are not configured");
    }
    if (!env.GMIB_INTERNAL_SECRET) {
      throw new Error("GMIB_INTERNAL_SECRET is not configured");
    }

    // Refresh RSS news every five minutes, then run the report scheduler.
    // Keeping both calls in one Cron invocation guarantees collection finishes
    // before worker-tick reads news_items for scheduled reports.
    const scheduledDate = new Date(controller.scheduledTime);
    const shouldCollectNews = scheduledDate.getUTCMinutes() % 5 === 0;
    let collection: Record<string, unknown> | null = null;

    if (shouldCollectNews) {
      collection = await postInternal(env.NEWS_COLLECTOR_URL, env.GMIB_INTERNAL_SECRET, "news-collector");
      if (collection.ok === false) {
        throw new Error("GMIB news-collector reported a failed collection");
      }
    }

    const payload = await postInternal(env.SUPABASE_WORKER_TICK_URL, env.GMIB_INTERNAL_SECRET, "worker-tick");
    if (payload.ok === false) {
      throw new Error("GMIB worker-tick reported a failed scheduled run");
    }

    console.log(JSON.stringify({
      event: "gmib-scheduled-tick",
      cron: controller.cron,
      scheduledAt: scheduledDate.toISOString(),
      collected: collection?.collected ?? null,
      sourcesChecked: collection?.sources_checked ?? null,
      sourcesFailed: collection?.sources_failed ?? null,
      claimed: payload.claimed ?? 0,
      sent: payload.sent ?? 0,
      failed: payload.failed ?? 0,
      skipped: payload.skipped ?? null,
    }));
  },
};
