import { NextResponse } from "next/server";

import {
  ACCOUNT_SESSION_COOKIE,
  ACCOUNT_SESSION_MAX_AGE_SECONDS,
  ACTIVATION_RPC_MISSING,
  cleanAccountText,
  createSession,
  createUser,
  findUserByUsername,
  isValidUsername,
  markActivationCodeUsed,
  normalizeUsername,
  registerAccountWithCode,
  toPublicAccount,
  touchUserLogin,
  validateActivationCode,
  verifyPassword,
} from "@/lib/server/account-auth";
import { ACCOUNT_GATE_COOKIE } from "@/lib/account-cookie-constants";
import { createAccountGateCookieValue } from "@/lib/account-gate-cookie";
import {
  getLoginClientIp,
  loginLockedMinutes,
  recordLoginFailure,
} from "@/lib/server/login-rate-limit";
import { formatSupabaseRestError, getSupabaseServerConfig } from "@/lib/server/supabase-rest";

function authSetupError(message: string): string {
  if (/app_users|activation_codes|app_sessions|schema cache|does not exist|PGRST/i.test(message)) {
    return "Tabel akun belum dibuat: silakan jalankan docs/account-supabase.sql di Supabase SQL Editor terlebih dahulu.";
  }
  return formatSupabaseRestError(message);
}

export async function POST(request: Request) {
  try {
    if (!getSupabaseServerConfig()) {
      return NextResponse.json({ ok: false, error: "Variabel lingkungan Supabase tidak dikonfigurasi." }, { status: 503 });
    }

    const body = await request.json().catch(() => ({}));
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const username = normalizeUsername(record.username);
    const password = cleanAccountText(record.password, 120);
    const activationCode = cleanAccountText(record.activationCode, 120);

    if (!isValidUsername(username)) {
      return NextResponse.json({ ok: false, error: "Nomor rekening harus terdiri dari 3-40 huruf, angka, garis bawah, simbol email, titik atau garis." }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json({ ok: false, error: "Kata sandi memerlukan setidaknya 6 karakter." }, { status: 400 });
    }

    const clientIp = getLoginClientIp(request);
    const lockedMinutes = loginLockedMinutes(clientIp);
    if (lockedMinutes > 0) {
      return NextResponse.json(
        { ok: false, error: `Terlalu banyak kegagalan, silakan buat janji ${lockedMinutes} Coba lagi dalam beberapa menit.` },
        { status: 429 },
      );
    }

    let user = await findUserByUsername(username);

    if (user) {
      if (user.status === "disabled") {
        return NextResponse.json({ ok: false, error: "Akun telah dinonaktifkan." }, { status: 403 });
      }
      if (!verifyPassword(password, cleanAccountText(user.password_hash, 300))) {
        recordLoginFailure(clientIp);
        return NextResponse.json({ ok: false, error: "Akun atau kata sandi salah." }, { status: 401 });
      }
    } else {
      if (!activationCode) {
        return NextResponse.json({ ok: false, error: "Anda perlu mengisi kode aktivasi saat pertama kali menggunakan akun ini." }, { status: 400 });
      }
      const displayName = cleanAccountText(record.displayName, 80) || username;
      try {
        // Atomic: claim the code + create the account in one locked transaction
        // so concurrent first-time registrations can't over-redeem a code.
        user = await registerAccountWithCode({ username, password, displayName, activationCode });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message !== ACTIVATION_RPC_MISSING) {
          // 无效激活码也计入失败:防止拿注册接口枚举激活码
          recordLoginFailure(clientIp);
          return NextResponse.json({ ok: false, error: message }, { status: 400 });
        }
        // RPC not installed yet (account-supabase.sql not run): fall back to the
        // legacy non-atomic flow so registration keeps working.
        try {
          await validateActivationCode(activationCode);
        } catch (legacyErr) {
          recordLoginFailure(clientIp);
          throw legacyErr;
        }
        user = await createUser({ username, password, displayName });
        await markActivationCodeUsed(activationCode, cleanAccountText(user.id, 120));
      }
    }

    const publicAccount = toPublicAccount(user);
    if (!publicAccount) {
      return NextResponse.json({ ok: false, error: "Data akun tidak normal." }, { status: 500 });
    }
    await touchUserLogin(publicAccount.id);
    const session = await createSession(publicAccount.id, request);
    const response = NextResponse.json({ ok: true, account: publicAccount, expiresAt: session.expiresAt });
    const gateCookie = await createAccountGateCookieValue(session.token, ACCOUNT_SESSION_MAX_AGE_SECONDS);
    response.cookies.set(ACCOUNT_SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: ACCOUNT_SESSION_MAX_AGE_SECONDS,
    });
    if (gateCookie) {
      response.cookies.set(ACCOUNT_GATE_COOKIE, gateCookie, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: ACCOUNT_SESSION_MAX_AGE_SECONDS,
      });
    }
    return response;
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: authSetupError(err instanceof Error ? err.message : String(err)) },
      { status: getSupabaseServerConfig() ? 400 : 503 },
    );
  }
}
