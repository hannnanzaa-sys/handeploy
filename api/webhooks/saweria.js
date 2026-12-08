import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

function extractOrderCode(body = {}) {
  const candidates = [
    body.message,
    body.note,
    body.comment,
    body.order_code,
    body.orderCode,
    body.order_id,
    body.orderId,
    body.data?.message,
    body.data?.note,
    body.data?.order_code,
  ];

  for (const val of candidates) {
    if (typeof val === "string") {
      const match = val.toUpperCase().match(/HXORD-[A-Z0-9-]+/);
      if (match) return match[0];
    }
  }
  return "";
}

function generateVipKey(days = 1) {
  const safeDays = Math.max(1, Math.min(365, Number(days) || 1));
  const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `HANX-${safeDays}D-${rand}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const orderCode = extractOrderCode(body);
    const amount = Number(body.amount_raw ?? body.amount ?? body.data?.amount_raw ?? body.data?.amount ?? 0);

    if (!orderCode) {
      return res.status(400).json({
        ok: false,
        error: "Order ID (HXORD-...) tidak ditemukan di pesan/catatan webhook.",
      });
    }

    const { data: order, error: findErr } = await supabase
      .from("hanx_orders")
      .select("*")
      .eq("order_code", orderCode)
      .single();

    if (findErr || !order) {
      return res.status(404).json({
        ok: false,
        error: `Order ${orderCode} tidak ditemukan di tabel hanx_orders.`,
      });
    }

    const expectedAmount = Number(order.total_price ?? order.amount ?? order.price ?? 0);
    if (expectedAmount > 0 && amount > 0 && amount < expectedAmount) {
      return res.status(400).json({
        ok: false,
        error: `Nominal pembayaran (${amount}) kurang dari tagihan (${expectedAmount}).`,
      });
    }

    const days = Math.max(1, Number(order.days) || 1);
    const keyCode = order.key_code || generateVipKey(days);
    const expiresAt = order.expires_at || new Date(Date.now() + days * 86400 * 1000).toISOString();

    const { data: updated, error: updErr } = await supabase
      .from("hanx_orders")
      .update({
        status: "PAID",
        key_code: keyCode,
        expires_at: expiresAt,
      })
      .eq("id", order.id)
      .select()
      .single();

    if (updErr) {
      return res.status(500).json({
        ok: false,
        error: updErr.message || "Gagal memperbarui status order menjadi PAID.",
      });
    }

    return res.status(200).json({
      ok: true,
      order_code: updated.order_code,
      status: updated.status,
      key_code: updated.key_code,
      roblox_username: updated.roblox_username,
      days,
      expires_at: updated.expires_at,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || "Terjadi kesalahan saat memproses webhook Saweria.",
    });
  }
}
