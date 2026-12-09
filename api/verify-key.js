import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const keyCode = String(body.key || body.keyCode || body.code || "").trim().toUpperCase();
    const username = String(body.username || "").trim();
    const singleUse = body.singleUse !== false;

    if (!keyCode || !username) {
      return NextResponse.json(
        { valid: false, message: "Key dan username Roblox wajib diisi." },
        { status: 400 }
      );
    }

    const { data, error } = await supabase.rpc("hanx_redeem_key", {
      p_key_code: keyCode,
      p_roblox_username: username,
      p_single_use: singleUse,
    });

    if (error) {
      return NextResponse.json(
        { valid: false, message: error.message || "Gagal verifikasi key di database." },
        { status: 500 }
      );
    }

    const payload = typeof data === "object" && data !== null ? data : {};
    const isValid = payload.valid === true || payload.ok === true;
    const days = Number(payload.days ?? 1) || 1;
    const durationSeconds = Number(payload.durationSeconds ?? days * 86400) || 86400;

    return NextResponse.json({
      valid: isValid,
      key_code: payload.key_code || keyCode,
      roblox_username: payload.roblox_username || username,
      days,
      durationSeconds,
      expires_at: payload.expires_at ?? null,
      message:
        payload.message ||
        (isValid
          ? "Key VIP aktif."
          : "Key tidak valid, sudah terpakai, atau username Roblox tidak cocok."),
    });
  } catch (err: any) {
    return NextResponse.json(
      { valid: false, message: err?.message || "Server error saat verifikasi key." },
      { status: 500 }
    );
  }
}
