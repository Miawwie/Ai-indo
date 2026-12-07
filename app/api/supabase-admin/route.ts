import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";

// Supabase 管理 API 代理：api.supabase.com 不对第三方站点返回 CORS 放行头，
// 浏览器直连会被拦，与微信/推送的一键部署走服务端转发是同一原因。
// Access Token 与取回的 service_role key 均只在本次请求中透传，不存储、不记录。

export const runtime = "nodejs";

const MANAGEMENT_API = "https://api.supabase.com/v1";
const MAX_ERROR_DETAIL_LENGTH = 600;

type AdminPayload = {
  action?: string;
  token?: string;
  projectRef?: string;
  organizationSlug?: string;
  regionCode?: string;
  sql?: string;
};

function cleanToken(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanProjectRef(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  return /^[a-z0-9]{16,24}$/.test(raw) ? raw : "";
}

function cleanOrganizationSlug(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  return /^[a-z0-9][a-z0-9_-]{1,79}$/.test(raw) ? raw : "";
}

function cleanRegionCode(value: unknown): "americas" | "emea" | "apac" {
  return value === "americas" || value === "emea" || value === "apac" ? value : "apac";
}

function safeErrorText(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\bsbp_[a-z0-9_-]{8,}\b/gi, "sbp_[已隐藏]")
    .replace(/\bsb_secret_[a-z0-9_-]{8,}\b/gi, "sb_secret_[已隐藏]")
    .replace(/\beyJ[a-z0-9_-]*\.[a-z0-9_-]+\.[a-z0-9_-]+\b/gi, "[JWT 已隐藏]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ERROR_DETAIL_LENGTH);
}

function detailFromUnknown(value: unknown): string {
  if (typeof value === "string") return safeErrorText(value);
  if (Array.isArray(value)) {
    return safeErrorText(value.map(detailFromUnknown).filter(Boolean).join("；"));
  }
  if (!value || typeof value !== "object") return "";

  const data = value as Record<string, unknown>;
  const keys = ["message", "error_description", "error", "detail", "details", "hint", "msg", "code"];
  const details = keys.map(key => detailFromUnknown(data[key])).filter(Boolean);
  return safeErrorText([...new Set(details)].join("；"));
}

async function upstreamMessage(response: Response, operation: string): Promise<string> {
  const raw = await response.text().catch(() => "");
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const detail = detailFromUnknown(parsed) || safeErrorText(raw);

  let guidance: string;
  if (response.status === 401) {
    guidance = "Supabase tidak menerima Token Akses ini. Harap konfirmasi bahwa Token lengkap yang dihasilkan oleh halaman token telah ditempel, dan token belum kedaluwarsa.";
  } else if (response.status === 403) {
    guidance = `Token Akses dikenali tetapi hilang " ${operation} "Izin yang diperlukan. Silakan periksa ruang lingkup organisasi/proyek dan izin otorisasi token.`;
  } else if (response.status === 429) {
    guidance = "Permintaan Supabase terlalu sering, harap tunggu sebentar dan coba lagi.";
  } else if (response.status >= 500) {
    guidance = "Layanan manajemen Supabase untuk sementara tidak normal, silakan coba lagi nanti.";
  } else {
    guidance = `Supabase gagal diselesaikan" ${operation}”。`;
  }

  return [
    guidance,
    `Langkah-langkah kegagalan: ${operation}（HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}）`,
    detail ? `Tip asli Supabase: ${detail}` : "Supabase tidak mengembalikan pesan kesalahan lebih lanjut.",
  ].join("\n");
}

async function managementFetch(token: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${MANAGEMENT_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
}

async function handleOrganizations(token: string): Promise<NextResponse> {
  const response = await managementFetch(token, "/organizations");
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "Baca daftar organisasi") }, { status: response.status });
  }
  const data = await response.json() as Array<{ id?: unknown; slug?: unknown; name?: unknown }>;
  const organizations = (Array.isArray(data) ? data : [])
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : "",
      slug: typeof item.slug === "string" ? item.slug : "",
      name: typeof item.name === "string" ? item.name : "",
    }))
    .filter((item) => item.slug);
  return NextResponse.json({ ok: true, organizations });
}

async function handleCreateProject(
  token: string,
  organizationSlug: string,
  regionCode: "americas" | "emea" | "apac",
): Promise<NextResponse> {
  // 只为创建请求生成一次，既不返回浏览器也不持久化。应用后续通过项目密钥工作，
  // 用户若需要直连数据库，可在自己的 Supabase Dashboard 中重设数据库密码。
  const dbPass = `${randomBytes(36).toString("base64url")}Aa1!`;
  const response = await managementFetch(token, "/projects", {
    method: "POST",
    body: JSON.stringify({
      name: "AI Phone Personal Cloud",
      organization_slug: organizationSlug,
      db_pass: dbPass,
      region_selection: { type: "smartGroup", code: regionCode },
    }),
  });
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "Buat proyek cloud pribadi") }, { status: response.status });
  }
  const data = await response.json() as { id?: unknown; ref?: unknown; status?: unknown };
  const projectRef = typeof data.ref === "string" ? data.ref : typeof data.id === "string" ? data.id : "";
  if (!cleanProjectRef(projectRef)) {
    return NextResponse.json({ ok: false, error: "Supabase membuat proyek tetapi tidak mengembalikan ID proyek yang valid." }, { status: 502 });
  }
  return NextResponse.json({
    ok: true,
    projectRef,
    status: typeof data.status === "string" ? data.status : "",
  });
}

async function handleProjectStatus(token: string, projectRef: string): Promise<NextResponse> {
  const response = await managementFetch(token, `/projects/${projectRef}`);
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "Kueri status proyek cloud pribadi") }, { status: response.status });
  }
  const data = await response.json() as { status?: unknown };
  return NextResponse.json({ ok: true, status: typeof data.status === "string" ? data.status : "" });
}

async function handleAssertDedicatedProject(token: string, projectRef: string): Promise<NextResponse> {
  const response = await managementFetch(token, `/projects/${projectRef}/database/query`, {
    method: "POST",
    body: JSON.stringify({
      query: `select case
        when to_regclass('public.ai_phone_cloud_meta') is not null then 'personal-cloud-safe-v2'
        when not exists (
          select 1 from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p')
            and c.relname <> all (array[
              'push_server_config', 'push_subscriptions', 'push_jobs', 'push_outbox',
              'push_shortcut_commands', 'push_bridge_config', 'push_bridge_snapshots',
              'push_screen_sessions', 'push_screen_threads'
            ])
        ) then 'personal-cloud-safe-v2'
        else 'shared-project-blocked'
      end as deployment_guard`,
      read_only: true,
    }),
  });
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "Periksa basis data target") }, { status: response.status });
  }
  const rows = await response.json().catch(() => null) as Array<{ deployment_guard?: unknown }> | null;
  const guard = Array.isArray(rows) && typeof rows[0]?.deployment_guard === "string"
    ? rows[0].deployment_guard
    : "";
  if (guard === "shared-project-blocked") {
    return NextResponse.json(
      { ok: false, error: "Terdeteksi bahwa proyek tersebut berisi tabel bisnis lain dan penerapan cloud pribadi telah dibatalkan. Silakan gunakan proyek Supabase mandiri yang baru." },
      { status: 409 },
    );
  }
  if (guard !== "personal-cloud-safe-v2") {
    return NextResponse.json({ ok: false, error: "Tidak dapat memastikan bahwa proyek target adalah cloud pribadi independen, penerapan telah dibatalkan." }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}

async function handleApiKeys(token: string, projectRef: string): Promise<NextResponse> {
  const response = await managementFetch(token, `/projects/${projectRef}/api-keys?reveal=true`);
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "Baca kunci proyek") }, { status: response.status });
  }
  const data = await response.json() as Array<{ name?: unknown; api_key?: unknown; type?: unknown }>;
  const rows = Array.isArray(data) ? data : [];
  const pick = (predicate: (row: { name?: unknown; type?: unknown }) => boolean): string => {
    const row = rows.find((item) => predicate(item) && typeof item.api_key === "string" && item.api_key.trim());
    return row && typeof row.api_key === "string" ? row.api_key.trim() : "";
  };
  // 旧版项目返回 name=service_role 的 JWT key；新版密钥体系是 type=secret 的 sb_secret_ key。
  const serviceRoleKey = pick((row) => row.name === "service_role") || pick((row) => row.type === "secret");
  if (!serviceRoleKey) {
    return NextResponse.json(
      { ok: false, error: "Tidak ada kunci service_role/rahasia yang tersedia untuk proyek ini, harap isi secara manual." },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true, serviceRoleKey });
}

async function handleRunSql(token: string, projectRef: string, sql: string): Promise<NextResponse> {
  const response = await managementFetch(token, `/projects/${projectRef}/database/query`, {
    method: "POST",
    body: JSON.stringify({ query: sql, read_only: false }),
  });
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "Jalankan inisialisasi cloud pribadi SQL") }, { status: response.status });
  }
  return NextResponse.json({ ok: true });
}

export async function POST(request: Request): Promise<NextResponse> {
  let payload: AdminPayload;
  try {
    payload = await request.json() as AdminPayload;
  } catch {
    return NextResponse.json({ ok: false, error: "Isi permintaan bukan JSON yang valid." }, { status: 400 });
  }

  const token = cleanToken(payload.token);
  if (!token) return NextResponse.json({ ok: false, error: "Token Akses tidak ada." }, { status: 400 });

  try {
    if (payload.action === "organizations") return await handleOrganizations(token);
    if (payload.action === "create_project") {
      const organizationSlug = cleanOrganizationSlug(payload.organizationSlug);
      if (!organizationSlug) return NextResponse.json({ ok: false, error: "ID organisasi adalah ilegal." }, { status: 400 });
      return await handleCreateProject(token, organizationSlug, cleanRegionCode(payload.regionCode));
    }

    const projectRef = cleanProjectRef(payload.projectRef);
    if (!projectRef) return NextResponse.json({ ok: false, error: "ID proyek adalah ilegal." }, { status: 400 });

    if (payload.action === "project_status") return await handleProjectStatus(token, projectRef);
    if (payload.action === "assert_dedicated_project") return await handleAssertDedicatedProject(token, projectRef);
    if (payload.action === "api_keys") return await handleApiKeys(token, projectRef);
    if (payload.action === "run_sql") {
      const sql = typeof payload.sql === "string" ? payload.sql : "";
      if (!sql.trim()) return NextResponse.json({ ok: false, error: "SQL tidak ada untuk dieksekusi." }, { status: 400 });
      if (sql.length > 100_000) return NextResponse.json({ ok: false, error: "SQL terlalu panjang." }, { status: 400 });
      return await handleRunSql(token, projectRef, sql);
    }
    return NextResponse.json({ ok: false, error: "Operasi tidak diketahui." }, { status: 400 });
  } catch (error) {
    const detail = safeErrorText(error instanceof Error ? error.message : String(error));
    return NextResponse.json({
      ok: false,
      error: [
        "Untuk sementara tidak dapat terhubung ke antarmuka manajemen Supabase, silakan periksa jaringan dan coba lagi.",
        detail ? `Kiat koneksi lokal: ${detail}` : "Tidak ada detail kesalahan koneksi yang tersedia.",
      ].join("\n"),
    }, { status: 502 });
  }
}
