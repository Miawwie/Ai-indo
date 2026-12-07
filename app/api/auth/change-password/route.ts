import { NextResponse } from "next/server";

import {
  cleanAccountText,
  findUserById,
  getCurrentAccount,
  updateUserPassword,
  verifyPassword,
} from "@/lib/server/account-auth";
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

    const record = await request.json().catch(() => ({})) as Record<string, unknown>;
    const oldPassword = cleanAccountText(record.oldPassword, 120);
    const newPassword = cleanAccountText(record.newPassword, 120);
    if (!oldPassword || !newPassword) {
      return NextResponse.json({ ok: false, error: "Silakan isi kata sandi Anda saat ini dan kata sandi baru." }, { status: 400 });
    }
    if (newPassword.length < 6) {
      return NextResponse.json({ ok: false, error: "Kata sandi baru harus terdiri dari minimal 6 karakter." }, { status: 400 });
    }
    if (newPassword === oldPassword) {
      return NextResponse.json({ ok: false, error: "Kata sandi baru tidak boleh sama dengan kata sandi saat ini." }, { status: 400 });
    }

    const user = await findUserById(account.id);
    if (!user || !verifyPassword(oldPassword, cleanAccountText(user.password_hash, 300))) {
      return NextResponse.json({ ok: false, error: "Kata sandi saat ini salah." }, { status: 400 });
    }

    await updateUserPassword(account.id, newPassword);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSupabaseRestError(err instanceof Error ? err.message : String(err)) },
      { status: 500 },
    );
  }
}
