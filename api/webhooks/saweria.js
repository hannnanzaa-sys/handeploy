const { createClient } = require("@supabase/supabase-js");

function getSupabaseAdmin() {
  const url =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    "";
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";

  if (!url || !key) {
    throw new Error("Missing Supabase URL or Service Role Key in Vercel env.");
  }

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function extractOrderCode(body) {
  const src = body && typeof body === "object" ? body : {};
  const nested = src.data && typeof src.data === "object" ? src.data : {};
  const candidates = [
    src.message,
    src.note,
    src.comment,
    src.order_code,
    src.orderCode,
    src.order_id,
    src.orderId,
    nested.message,
    nested.note,
    nested.order_code,
  ];

  for (const val of candidates) {
    if (typeof val === "string") {
      const match = val.toUpperCase().match(/HXORD-[A-Z0-9-]+/);
      if (match) return match[0];
    }
  }
  return "";
}

function generateVipKey(days) {
  const safeDays = Math.max(1, Math.min(365, Number(days) || 1));
  const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `HANX-${safeDays}D-${rand}`;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    const supabase = getSupabaseAdmin();

    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body || "{}");
      } catch (_) {
        body = {};
      }
    }
    if (!body || typeof body !== "object") {
      body = {};
    }

    const orderCode = extractOrderCode(body);
    const amount = Number(
      body.amount_raw ??
        body.amount ??
        (body.data && body.data.amount_raw) ??
        (body.data && body.data.amount) ??
        0
    );

    if (!orderCode) {
      return res.status(400).json({
        ok: false,
        error: "Order ID (HXORD-...) tidak ditemukan di pesan/catatan webhook.",
      });
    }

    let order = null;
    const byCode = await supabase
      .from("hanx_orders")
      .select("*")
      .eq("order_code", orderCode)
      .maybeSingle();

    if (byCode.data) {
      order = byCode.data;
    } else {
      const byId = await supabase
        .from("hanx_orders")
        .select("*")
        .eq("id", orderCode)
        .maybeSingle();
      order = byId.data || null;
    }

    if (!order) {
      return res.status(404).json({
        ok: false,
        error: `Order ${orderCode} tidak ditemukan di tabel hanx_orders.`,
      });
    }

    const expectedAmount = Number(
      order.total_price ?? order.amount ?? order.price ?? 0
    );
    if (expectedAmount > 0 && amount > 0 && amount < expectedAmount) {
      return res.status(400).json({
        ok: false,
        error: `Nominal pembayaran (${amount}) kurang dari tagihan (${expectedAmount}).`,
      });
    }

    const days = Math.max(1, Number(order.days) || 1);
    const keyCode = order.key_code || generateVipKey(days);
    const expiresAt =
      order.expires_at ||
      new Date(Date.now() + days * 86400 * 1000).toISOString();

    const updatePayload = {
      status: "PAID",
      key_code: keyCode,
      expires_at: expiresAt,
    };

    const { data: updated, error: updErr } = await supabase
      .from("hanx_orders")
      .update(updatePayload)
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
      order_code: updated.order_code || orderCode,
      status: updated.status,
      key_code: updated.key_code,
      roblox_username: updated.roblox_username || updated.bound_username || "",
      days,
      expires_at: updated.expires_at,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: (err && err.message) || "Internal webhook error",
    });
  }
};
