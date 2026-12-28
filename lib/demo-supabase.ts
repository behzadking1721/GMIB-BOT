import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, any>;
type TableData = Record<string, Row[]>;

type Filter = { column: string; operator: "eq" | "neq" | "in" | "is" | "not_is" | "gte"; value: any };
type Sort = { column: string; ascending: boolean };

interface DemoResult {
  data: any;
  error: { message: string } | null;
  count: number | null;
}

const DATABASE_KEY = "gmib-demo-database-v1";
const SESSION_KEY = "gmib-demo-session-v1";
const DEMO_USER_ID = "00000000-0000-4000-8000-000000000001";

function id(suffix: number): string {
  return `00000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
}

function makeSeedData(): TableData {
  const now = Date.now();
  const iso = (hoursAgo: number) => new Date(now - hoursAgo * 60 * 60 * 1000).toISOString();
  const sourceNames = [
    ["CoinDesk RSS", "crypto", "rss", "green", 4, "https://www.coindesk.com/arc/outboundfeeds/rss/"],
    ["Cointelegraph RSS", "crypto", "rss", "green", 4, "https://cointelegraph.com/rss"],
    ["Decrypt RSS", "crypto", "rss", "green", 4, "https://decrypt.co/feed"],
    ["Investing.com Forex RSS", "forex", "rss", "yellow", 3, "https://www.investing.com/rss/news_1.rss"],
    ["ForexLive RSS", "forex", "rss", "green", 4, "https://www.forexlive.com/feed/news"],
    ["Reuters World RSS", "economy", "rss", "red", 4, "https://feeds.reuters.com/reuters/worldNews"],
    ["Al Jazeera Economy RSS", "economy", "rss", "green", 4, "https://www.aljazeera.com/xml/rss/all.xml"],
    ["CNBC Economy RSS", "economy", "rss", "green", 4, "https://www.cnbc.com/id/10001147/device/rss/rss.html"],
    ["Investing.com Commodities RSS", "commodities", "rss", "yellow", 3, "https://www.investing.com/rss/news_11.rss"],
    ["CoinGecko API", "crypto", "api", "yellow", 5, "https://api.coingecko.com/api/v3"],
    ["Frankfurter FX API", "forex", "api", "green", 4, "https://api.frankfurter.app"],
    ["open.er-api Exchange Rates", "iranian", "api", "yellow", 3, "https://open.er-api.com/v6/latest/USD"],
    ["gold-api Metal Prices", "commodities", "api", "yellow", 3, "https://api.gold-api.com"],
    ["Tehran Stock Exchange (TSETMC)", "iranian", "scrape", "orange", 2, "http://www.tsetmc.com"],
  ] as const;

  const sources = sourceNames.map((row, index) => ({
    id: id(index + 10),
    name: row[0],
    category: row[1],
    kind: row[2],
    status: row[3],
    reliability: row[4],
    website: row[5],
    feed_url: row[2] === "rss" ? row[5] : null,
    owner_id: null,
    language: "en",
    docs_url: null,
    free: true,
    api_key_required: false,
    commercial_use_ok: true,
    active: row[0] !== "Reuters World RSS",
    created_at: iso(24 * 20),
  }));

  const chatId = id(1);
  const chat = {
    id: chatId,
    chat_id: -1001234567890,
    title: "GMIB — Demo Market Channel",
    type: "channel",
    language: "fa",
    timezone: "Asia/Tehran",
    enabled_markets: ["crypto", "forex", "stocks", "iranian", "economy", "commodities"],
    section_toggles: {},
    breaking_news_enabled: true,
    donation_banner_enabled: false,
    is_active: true,
    added_by: DEMO_USER_ID,
    created_at: iso(24 * 5),
    updated_at: iso(1),
  };

  const news = [
    { title: "نمونه آزمایشی: مرور وضعیت بازار رمزارزها", market: "crypto", topic: "general", importance: 4, is_breaking: false, sourceIndex: 9, hours: 1 },
    { title: "نمونه آزمایشی: نوسان فرضی در جفت‌ارز EUR/USD", market: "forex", topic: "macro", importance: 3, is_breaking: false, sourceIndex: 10, hours: 3 },
    { title: "نمونه آزمایشی: بررسی شاخص‌های سهام جهانی", market: "stocks", topic: "general", importance: 3, is_breaking: false, sourceIndex: 7, hours: 5 },
    { title: "نمونه آزمایشی: چشم‌انداز فرضی قیمت طلا", market: "commodities", topic: "general", importance: 4, is_breaking: false, sourceIndex: 12, hours: 8 },
    { title: "نمونه آزمایشی: مرور اقتصاد و تورم جهانی", market: "economy", topic: "macro", importance: 3, is_breaking: false, sourceIndex: 6, hours: 11 },
    { title: "نمونه آزمایشی: خلاصه‌ای از بازارهای ایران", market: "iranian", topic: "general", importance: 2, is_breaking: false, sourceIndex: 13, hours: 16 },
  ].map((item, index) => ({
    id: id(100 + index),
    source_id: sources[item.sourceIndex].id,
    url: `https://example.com/gmib-demo/news-${index + 1}`,
    url_hash: `gmib-demo-hash-${index + 1}`,
    title: item.title,
    summary: "این رکورد صرفاً داده ساختگی برای آزمایش داشبورد است و خبر واقعی یا داده معاملاتی محسوب نمی‌شود.",
    market: item.market,
    topic: item.topic,
    language: "fa",
    importance: item.importance,
    is_breaking: item.is_breaking,
    published_at: iso(item.hours),
    fetched_at: iso(item.hours - 0.1),
  }));

  const schedules = [
    { id: id(200), chat_id: chatId, report_type: "crypto", enabled: true, time_of_day: "07:30", last_run_at: iso(24), next_run_at: iso(-12), created_at: iso(24 * 3) },
    { id: id(201), chat_id: chatId, report_type: "forex", enabled: true, time_of_day: "08:00", last_run_at: iso(20), next_run_at: iso(-16), created_at: iso(24 * 3) },
    { id: id(202), chat_id: chatId, report_type: "commodities", enabled: false, time_of_day: "09:00", last_run_at: null, next_run_at: null, created_at: iso(24 * 2) },
  ];

  const health = sources.slice(0, 8).map((source, index) => ({
    id: id(300 + index),
    source_id: source.id,
    checked_at: iso(index * 2 + 0.5),
    ok: index !== 3 && index !== 5,
    latency_ms: index === 3 ? 8000 : 350 + index * 190,
    error: index === 3 ? "Demo sample: simulated timeout" : index === 5 ? "Demo sample: simulated HTTP 503" : null,
  }));

  const logs = [
    ["info", "demo", "Demo environment initialized; no production services are connected."],
    ["info", "scheduler", "Demo schedule loaded for the sample channel."],
    ["warn", "sources", "A sample source is marked as delayed for UI testing."],
    ["error", "sources", "A simulated source timeout is shown for diagnostics testing."],
    ["info", "auth", "Demo administrator session is available in this browser only."],
  ].map((row, index) => ({
    id: id(400 + index),
    level: row[0],
    scope: row[1],
    message: row[2],
    meta: null,
    created_at: iso(index * 3),
  }));

  return {
    profiles: [{ id: DEMO_USER_ID, email: "demo@gmib.local", role: "main_admin", display_name: "GMIB Demo Admin", created_at: iso(24 * 10) }],
    chats: [chat],
    chat_admins: [{ id: id(2), chat_id: chatId, user_id: DEMO_USER_ID, created_at: iso(24 * 5) }],
    schedules,
    chat_sources: [],
    news_sources: sources,
    news_items: news,
    reports: [
      { id: id(500), chat_id: chatId, report_type: "crypto", language: "fa", content: { demo: true, text: "Sample report only" }, data_quality: "delayed", telegram_message_id: null, created_at: iso(7) },
      { id: id(501), chat_id: chatId, report_type: "forex", language: "fa", content: { demo: true, text: "Sample report only" }, data_quality: "delayed", telegram_message_id: null, created_at: iso(31) },
    ],
    source_health: health,
    system_logs: logs,
    app_settings: [
      { key: "default_language", value: "fa", updated_at: iso(24) },
      { key: "breaking_news_min_importance", value: 5, updated_at: iso(24) },
      { key: "donation_text_fa", value: "اگر GMIB برای شما مفید است، می‌توانید به‌صورت داوطلبانه از آن حمایت کنید. حمایت هیچ قابلیتی را باز نمی‌کند.", updated_at: iso(24) },
      { key: "donation_text_en", value: "You can support GMIB voluntarily. Donations never unlock features.", updated_at: iso(24) },
      { key: "donation_stars_enabled", value: false, updated_at: iso(24) },
      { key: "donation_suggested_amounts", value: [25, 50, 100, 250], updated_at: iso(24) },
      { key: "donation_external_url", value: "", updated_at: iso(24) },
    ],
    donation_payments: [],
  };
}

let database: TableData | null = null;
let sessionCache: any = null;
const authListeners = new Set<(event: string, session: any) => void>();

function getDatabase(): TableData {
  if (database) return database;

  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(DATABASE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as TableData;
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.chats) && Array.isArray(parsed.news_sources)) {
          database = parsed;
          return database;
        }
      }
    } catch {
      // If local demo data is invalid, fall back to the clean in-memory seed.
    }
  }

  database = makeSeedData();
  persistDatabase();
  return database;
}

function persistDatabase(): boolean {
  if (typeof window === "undefined" || !database) return true;
  try {
    window.localStorage.setItem(DATABASE_KEY, JSON.stringify(database));
    return true;
  } catch {
    return false;
  }
}

export function resetDemoDatabase(): boolean {
  const previousDatabase = database;
  database = makeSeedData();
  if (persistDatabase()) return true;
  database = previousDatabase;
  return false;
}

function readSession(): any {
  if (sessionCache) return sessionCache;
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(SESSION_KEY);
      if (saved) {
        sessionCache = JSON.parse(saved);
        return sessionCache;
      }
    } catch {
      // Ignore invalid local session state.
    }
  }
  return null;
}

function writeSession(session: any): boolean {
  if (typeof window === "undefined") {
    sessionCache = session;
    return true;
  }
  try {
    if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(SESSION_KEY);
    sessionCache = session;
    return true;
  } catch {
    return false;
  }
}

function demoUser(email = "demo@gmib.local"): Row {
  return {
    id: DEMO_USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email,
    email_confirmed_at: new Date().toISOString(),
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: { display_name: "GMIB Demo Admin" },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function newDemoSession(email = "demo@gmib.local"): Row {
  return {
    access_token: "",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: "",
    user: demoUser(email),
  };
}

class DemoQuery implements PromiseLike<DemoResult> {
  private operation: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private columns = "*";
  private payload: Row | Row[] | null = null;
  private filters: Filter[] = [];
  private sorts: Sort[] = [];
  private maxRows: number | null = null;
  private includeCount = false;
  private headOnly = false;
  private returnRows = false;
  private conflictColumns: string[] = [];

  constructor(private readonly table: string) {}

  select(columns = "*", options?: { count?: string; head?: boolean }): this {
    this.columns = columns;
    this.includeCount = options?.count === "exact";
    this.headOnly = options?.head === true;
    if (this.operation !== "select") this.returnRows = true;
    return this;
  }

  insert(values: Row | Row[]): this {
    this.operation = "insert";
    this.payload = values;
    return this;
  }

  upsert(values: Row | Row[], options?: { onConflict?: string }): this {
    this.operation = "upsert";
    this.payload = values;
    this.conflictColumns = (options?.onConflict ?? "").split(",").map((v) => v.trim()).filter(Boolean);
    return this;
  }

  update(values: Row): this {
    this.operation = "update";
    this.payload = values;
    return this;
  }

  delete(): this {
    this.operation = "delete";
    return this;
  }

  eq(column: string, value: any): this {
    this.filters.push({ column, operator: "eq", value });
    return this;
  }

  neq(column: string, value: any): this {
    this.filters.push({ column, operator: "neq", value });
    return this;
  }

  is(column: string, value: any): this {
    this.filters.push({ column, operator: "is", value });
    return this;
  }

  in(column: string, values: any[]): this {
    this.filters.push({ column, operator: "in", value: values });
    return this;
  }

  not(column: string, operator: string, value: any): this {
    if (operator === "is") {
      this.filters.push({ column, operator: "not_is", value });
    }
    return this;
  }

  gte(column: string, value: any): this {
    this.filters.push({ column, operator: "gte", value });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    const ascending = options?.ascending !== false;
    for (const name of column.split(",").map((v) => v.trim()).filter(Boolean)) {
      this.sorts.push({ column: name, ascending });
    }
    return this;
  }

  limit(value: number): this {
    this.maxRows = Math.max(0, value);
    return this;
  }

  maybeSingle(): Promise<DemoResult> {
    return this.execute().then((result) => ({
      ...result,
      data: Array.isArray(result.data) ? result.data[0] ?? null : result.data,
    }));
  }

  single(): Promise<DemoResult> {
    return this.maybeSingle();
  }

  then<TResult1 = DemoResult, TResult2 = never>(
    onfulfilled?: ((value: DemoResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled ?? undefined, onrejected ?? undefined);
  }

  private matches(row: Row): boolean {
    return this.filters.every((filter) => {
      const value = row[filter.column];
      switch (filter.operator) {
        case "eq": return value === filter.value;
        case "neq": return value !== filter.value;
        case "is": return filter.value === null ? value == null : value === filter.value;
        case "in": return Array.isArray(filter.value) && filter.value.includes(value);
        case "not_is": return filter.value === null ? value != null : value !== filter.value;
        case "gte": return value != null && String(value) >= String(filter.value);
        default: return true;
      }
    });
  }

  private project(row: Row, tables: TableData): Row {
    const result = { ...row };
    if (this.columns.includes("news_sources(")) {
      const source = tables.news_sources?.find((item) => item.id === row.source_id);
      result.news_sources = source ? { name: source.name } : null;
    }
    if (this.columns.includes("chats(")) {
      const chat = tables.chats?.find((item) => item.id === row.chat_id);
      result.chats = chat ? { title: chat.title } : null;
    }
    return result;
  }

  private async execute(): Promise<DemoResult> {
    const tables = getDatabase();
    const snapshot = this.operation === "select"
      ? null
      : JSON.parse(JSON.stringify(tables)) as TableData;
    const rows = tables[this.table] ?? (tables[this.table] = []);
    let affected: Row[] = [];
    let persistenceError: string | null = null;

    if (this.operation === "select") {
      affected = rows.filter((row) => this.matches(row));
    } else if (this.operation === "insert") {
      const values = Array.isArray(this.payload) ? this.payload : this.payload ? [this.payload] : [];
      affected = values.map((value) => this.withDefaults(value));
      rows.push(...affected);
      if (!persistDatabase()) persistenceError = "Changes are in memory but could not be saved to browser storage. Check browser storage availability and try again.";
    } else if (this.operation === "upsert") {
      const values = Array.isArray(this.payload) ? this.payload : this.payload ? [this.payload] : [];
      for (const value of values) {
        const existing = this.conflictColumns.length
          ? rows.find((row) => this.conflictColumns.every((column) => row[column] === value[column]))
          : undefined;
        if (existing) {
          Object.assign(existing, value);
          affected.push(existing);
        } else {
          const created = this.withDefaults(value);
          rows.push(created);
          affected.push(created);
        }
      }
      if (!persistDatabase()) persistenceError = "Changes are in memory but could not be saved to browser storage. Check browser storage availability and try again.";
    } else if (this.operation === "update") {
      affected = rows.filter((row) => this.matches(row));
      for (const row of affected) Object.assign(row, this.payload ?? {});
      if (!persistDatabase()) persistenceError = "Changes are in memory but could not be saved to browser storage. Check browser storage availability and try again.";
    } else if (this.operation === "delete") {
      affected = rows.filter((row) => this.matches(row));
      tables[this.table] = rows.filter((row) => !this.matches(row));
      if (!persistDatabase()) persistenceError = "Changes are in memory but could not be saved to browser storage. Check browser storage availability and try again.";
    }

    if (persistenceError) {
      if (snapshot) database = snapshot;
      return { data: null, error: { message: persistenceError }, count: null };
    }

    const count = this.includeCount ? affected.length : null;
    if (this.operation === "select" && this.headOnly) {
      return { data: null, error: null, count };
    }

    if (this.operation === "select") {
      for (const sort of [...this.sorts].reverse()) {
        affected.sort((a, b) => {
          const av = a[sort.column];
          const bv = b[sort.column];
          if (av == null && bv == null) return 0;
          if (av == null) return sort.ascending ? -1 : 1;
          if (bv == null) return sort.ascending ? 1 : -1;
          const comparison = typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av).localeCompare(String(bv));
          return sort.ascending ? comparison : -comparison;
        });
      }
      if (this.maxRows !== null) affected = affected.slice(0, this.maxRows);
    }

    const projected = affected.map((row) => this.project(row, tables));
    const data = this.operation === "select" || this.returnRows ? projected : null;
    return { data, error: persistenceError ? { message: persistenceError } : null, count };
  }

  private withDefaults(value: Row): Row {
    const createdAt = new Date().toISOString();
    return {
      id: value.id ?? (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `demo-${Date.now()}-${Math.random().toString(16).slice(2)}`),
      created_at: value.created_at ?? createdAt,
      ...value,
    };
  }
}

function createDemoClient(): any {
  const auth = {
    onAuthStateChange(callback: (event: string, session: any) => void) {
      authListeners.add(callback);
      Promise.resolve().then(() => callback("INITIAL_SESSION", readSession()));
      return {
        data: {
          subscription: {
            unsubscribe() {
              authListeners.delete(callback);
            },
          },
        },
      };
    },
    async getSession() {
      return { data: { session: readSession() }, error: null };
    },
    async signInWithPassword(credentials: { email?: string; password?: string }) {
      const email = (credentials.email ?? "").trim().toLowerCase();
      if (email !== "demo@gmib.local" || credentials.password !== "demo123") {
        return { data: { user: null, session: null }, error: { message: "Use the demo account: demo@gmib.local / demo123" } };
      }
      const session = newDemoSession(email);
      if (!writeSession(session)) {
        return {
          data: { user: null, session: null },
          error: { message: "Demo sign-in could not be saved to browser storage. Check browser storage availability and try again." },
        };
      }
      for (const listener of Array.from(authListeners)) listener("SIGNED_IN", session);
      return { data: { user: session.user, session }, error: null };
    },
    async signUp() {
      return {
        data: { user: null, session: null },
        error: { message: "Sign-up is disabled in demo mode. Use demo@gmib.local / demo123." },
      };
    },
    async signOut() {
      if (!writeSession(null)) {
        return {
          error: { message: "Demo sign-out could not be saved to browser storage. Your session is still active; check browser storage availability and try again." },
        };
      }
      for (const listener of Array.from(authListeners)) listener("SIGNED_OUT", null);
      return { error: null };
    },
    async getUser() {
      const session = readSession();
      return { data: { user: session?.user ?? null }, error: session ? null : { message: "No demo session" } };
    },
  };

  return {
    auth,
    from(table: string) {
      return new DemoQuery(table);
    },
    async rpc() {
      return { data: null, error: { message: "RPC calls are not available in the isolated demo database." } };
    },
  };
}

let demoClient: any;

export function createDemoSupabaseClient(): SupabaseClient {
  if (!demoClient) demoClient = createDemoClient();
  return demoClient as SupabaseClient;
}
