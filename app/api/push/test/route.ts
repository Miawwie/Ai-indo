import { NextResponse } from "next/server";

import { getCurrentAccount } from "@/lib/server/account-auth";
import { resolvePushSubject, sendPushToUser } from "@/lib/server/push-service";
import { formatSupabaseRestError, getSupabaseServerConfig } from "@/lib/server/supabase-rest";

export async function POST(request: Request) {
  try {
    if (!getSupabaseServerConfig()) {
      return NextResponse.json({ ok: false, error: "Variabel lingkungan Supabase tidak dikonfigurasi." }, { status: 503 });
    }
    const account = await getCurrentAccount(request);
    if (!account) {
      return NextResponse.json({ ok: false, error: "Tidak masuk." }, { status: 401 });
    }
    // 留出杀后台的时间窗：请求收到后等 6 秒再发送（客户端此时可能已经被杀，无妨）。
    await new Promise(resolve => setTimeout(resolve, 6000));
    const result = await sendPushToUser(account.id, {
      title: "ponsel kecil",
      body: "Dorongan offline terhubung. Anda juga dapat menerima pemberitahuan tersebut meskipun Anda mematikan latar belakang.",
      tag: "push-test",
      url: new URL("/", request.url).toString(),
    }, resolvePushSubject(request.url));
    if (result.total === 0) {
      return NextResponse.json({ ok: false, error: "Akun saat ini tidak memiliki langganan push, harap aktifkan push offline terlebih dahulu." }, { status: 400 });
    }
    if (result.sent === 0) {
      return NextResponse.json({ ok: false, error: `Pengiriman gagal: ${result.errors[0] || "kesalahan yang tidak diketahui"}` }, { status: 500 });
    }
    return NextResponse.json({ ok: true, sent: result.sent, total: result.total });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSupabaseRestError(err instanceof Error ? err.message : String(err)) },
      { status: 500 },
    );
  }
}
