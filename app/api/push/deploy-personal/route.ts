import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 60;

const GATEWAY_SLUG = "ai-phone-push";
const GENERATE_SLUG = "push-generate";
const RESULT_SLUG = "push-shortcut-result";
const BRIDGE_SLUG = "push-bridge";
const SCREEN_SLUG = "screen-chat";

type DeployRequest = {
  projectRef?: string;
  token?: string;
  gatewayCode?: string;
  generateCode?: string;
  resultCode?: string;
  bridgeCode?: string;
  screenChatCode?: string;
  schemaSql?: string;
};

async function upstreamMessage(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  if (!text) return `Supabase mengembalikan HTTP ${response.status}`;
  try {
    const data = JSON.parse(text) as { message?: unknown; error?: unknown };
    const message = typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : "";
    return (message || text).slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}
async function deployFunction(params: {
  projectRef: string;
  token: string;
  slug: string;
  code: string;
}): Promise<Response> {
  const form = new FormData();
  form.append("metadata", JSON.stringify({
    name: params.slug,
    entrypoint_path: "index.ts",
    verify_jwt: false,
  }));
  form.append("file", new Blob([params.code], { type: "application/typescript" }), "index.ts");
  return fetch(
    `https://api.supabase.com/v1/projects/${params.projectRef}/functions/deploy?slug=${params.slug}`,
    { method: "POST", headers: { Authorization: `Bearer ${params.token}` }, body: form },
  );
}

async function assertDedicatedProject(params: {
  projectRef: string;
  token: string;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const response = await fetch(`https://api.supabase.com/v1/projects/${params.projectRef}/database/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.token}`,
      "Content-Type": "application/json",
    },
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
    return { ok: false, status: response.status, error: await upstreamMessage(response) };
  }

  const rows = await response.json().catch(() => null) as Array<{ deployment_guard?: unknown }> | null;
  const guard = Array.isArray(rows) && typeof rows[0]?.deployment_guard === "string"
    ? rows[0].deployment_guard
    : "";
  if (guard === "shared-project-blocked") {
    return {
      ok: false,
      status: 409,
      error: "Terdeteksi bahwa proyek tersebut berisi tabel bisnis lain dan penerapan cloud pribadi telah dibatalkan. Silakan gunakan proyek Supabase mandiri yang baru.",
    };
  }
  if (guard !== "personal-cloud-safe-v2") {
    return { ok: false, status: 502, error: "Tidak dapat memastikan bahwa proyek target adalah cloud pribadi independen, penerapan telah dibatalkan." };
  }
  return { ok: true };
}

export async function POST(request: Request) {
  let payload: DeployRequest;
  try {
    payload = await request.json() as DeployRequest;
  } catch {
    return NextResponse.json({ ok: false, error: "Permintaan tersebut salah format." }, { status: 400 });
  }

  const projectRef = typeof payload.projectRef === "string" ? payload.projectRef.trim() : "";
  const token = typeof payload.token === "string" ? payload.token.trim() : "";
  const gatewayCode = typeof payload.gatewayCode === "string" ? payload.gatewayCode : "";
  const generateCode = typeof payload.generateCode === "string" ? payload.generateCode : "";
  const resultCode = typeof payload.resultCode === "string" ? payload.resultCode : "";
  const bridgeCode = typeof payload.bridgeCode === "string" ? payload.bridgeCode : "";
  const screenChatCode = typeof payload.screenChatCode === "string" ? payload.screenChatCode : "";
  const schemaSql = typeof payload.schemaSql === "string" ? payload.schemaSql : "";

  if (!/^[a-z0-9]{15,40}$/.test(projectRef)) {
    return NextResponse.json({ ok: false, error: "ID proyek Supabase tidak valid." }, { status: 400 });
  }
  if (!token) return NextResponse.json({ ok: false, error: "Token Akses tidak ada." }, { status: 400 });
  if (
    !gatewayCode.includes("ai-phone-personal-push-gateway")
    || !gatewayCode.includes("Deno.serve")
    || gatewayCode.length > 600_000
  ) {
    return NextResponse.json({ ok: false, error: "Paket penerapan gateway push offline tidak valid." }, { status: 400 });
  }
  if (
    !generateCode.includes("离线推送·兜底生成执行器")
    || !generateCode.includes("Deno.serve")
    || generateCode.length > 900_000
  ) {
    return NextResponse.json({ ok: false, error: "Paket penerapan generator offline tidak valid." }, { status: 400 });
  }
  if (
    !resultCode.includes("iPhone 快捷指令结果入口")
    || !resultCode.includes("Deno.serve")
    || resultCode.length > 600_000
  ) {
    return NextResponse.json({ ok: false, error: "Perintah pintasan menghasilkan paket penerapan entri tidak valid." }, { status: 400 });
  }
  if (
    !bridgeCode.includes("现实桥服务端联动执行器")
    || !bridgeCode.includes("Deno.serve")
    || bridgeCode.length > 900_000
  ) {
    return NextResponse.json({ ok: false, error: "Paket penerapan aktuator linkage jembatan realitas tidak valid." }, { status: 400 });
  }
  if (
    !screenChatCode.includes("屏幕速聊·同步问答入口")
    || !screenChatCode.includes("Deno.serve")
    || screenChatCode.length > 600_000
  ) {
    return NextResponse.json({ ok: false, error: "Paket penyebaran portal obrolan kecepatan layar tidak valid." }, { status: 400 });
  }
  if (
    !schemaSql.startsWith("-- ai-phone-personal-push-schema-v1")
    || !schemaSql.includes("create table if not exists public.push_jobs")
    || !schemaSql.includes("__PROJECT_REF__")
    || schemaSql.length > 300_000
  ) {
    return NextResponse.json({ ok: false, error: "Skrip basis data push offline tidak valid." }, { status: 400 });
  }

  try {
    // 必须在部署同名函数之前检查。主项目也有 push-generate / push-bridge；
    // 若先部署再查库，错误目标会先覆盖生产函数版本。
    const dedicatedProject = await assertDedicatedProject({ projectRef, token });
    if (!dedicatedProject.ok) {
      return NextResponse.json(
        { ok: false, step: "Gagal memeriksa proyek mandiri", error: dedicatedProject.error },
        { status: dedicatedProject.status },
      );
    }

    const gateway = await deployFunction({ projectRef, token, slug: GATEWAY_SLUG, code: gatewayCode });
    if (!gateway.ok) {
      return NextResponse.json(
        { ok: false, step: "Gagal menyebarkan gateway push offline", error: await upstreamMessage(gateway) },
        { status: gateway.status },
      );
    }

    const generator = await deployFunction({ projectRef, token, slug: GENERATE_SLUG, code: generateCode });
    if (!generator.ok) {
      return NextResponse.json(
        { ok: false, step: "Gagal menerapkan generator offline", error: await upstreamMessage(generator) },
        { status: generator.status },
      );
    }

    const result = await deployFunction({ projectRef, token, slug: RESULT_SLUG, code: resultCode });
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, step: "Entri hasil perintah pintasan penerapan gagal", error: await upstreamMessage(result) },
        { status: result.status },
      );
    }

    const bridge = await deployFunction({ projectRef, token, slug: BRIDGE_SLUG, code: bridgeCode });
    if (!bridge.ok) {
      return NextResponse.json(
        { ok: false, step: "Gagal menerapkan aktuator linkage jembatan realitas", error: await upstreamMessage(bridge) },
        { status: bridge.status },
      );
    }

    const screenChat = await deployFunction({ projectRef, token, slug: SCREEN_SLUG, code: screenChatCode });
    if (!screenChat.ok) {
      return NextResponse.json(
        { ok: false, step: "Gagal menyebarkan portal obrolan layar", error: await upstreamMessage(screenChat) },
        { status: screenChat.status },
      );
    }

    const query = schemaSql.replaceAll("__PROJECT_REF__", projectRef);
    const database = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, read_only: false }),
    });
    if (!database.ok) {
      return NextResponse.json(
        { ok: false, step: "Gagal menginisialisasi basis data push offline", error: await upstreamMessage(database) },
        { status: database.status },
      );
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: "Antarmuka manajemen Supabase tidak dapat dihubungkan saat ini." }, { status: 502 });
  }
}
