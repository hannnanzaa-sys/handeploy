function getEnvConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ""
  ).replace(/\/+$/, "");

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const webhookSecret = process.env.SAWERIA_WEBHOOK_SECRET || "";

  return { url, serviceKey, webhookSecret };
}

function parseJsonBody(req) {
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body || "{}");
    } catch (_) {
      body = {};
    }
  }
  return body && typeof body === "object" ? body : {};
}

function extractOrderId(body) {
  const candidates = [
    body.order_id,
    body.orderId,
    body.message,
    body.note,
    body.comment,
    body.description,
    body.raw_payload?.message,
    body.data?.message,
  ];

  for (const val of candidates) {
    if (!val) continue;
    const match = String(val).toUpperCase().match(/\bHXORD-[A-Z0-9]+-[A-Z0-9]+\b/);
    if (match) return match[0];
  }
  return "";
}

function extractAmount(body) {
  const raw =
    body.amount_raw ??
    body.amount ??
    body.total ??
    body.donation_amount ??
    body.data?.amount_raw ??
    body.data?.amount ??
    0;
  const num = Number(String(raw).replace(/[^0-9.-]+/g, ""));
  return Number.isFinite(num) ? Math.round(num) : 0;
}

function makeKeyCode(days) {
  const d = Math.max(1, parseInt(days, 10) || 1);
  const rand = Math.random().toString(36).substring(2, 10).toUpperCase();
  return `HANX-${d}D-${rand}`;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Webhook-Token");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    const { url, serviceKey, webhookSecret } = getEnvConfig();
    if (!url || !serviceKey) {
      return res.status(500).json({
        ok: false,
        error: "SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum di-set di Vercel.",
      });
    }

    const body = parseJsonBody(req);

    if (webhookSecret) {
      const providedSecret =
        req.headers["x-webhook-token"] ||
        req.query?.token ||
        body.token ||
        "";
      if (String(providedSecret) !== String(webhookSecret)) {
        return res.status(401).json({
          ok: false,
          error: "Webhook token tidak valid.",
        });
      }
    }

    const orderId = extractOrderId(body);
    if (!orderId) {
      return res.status(400).json({
        ok: false,
        error: "Order ID (HXORD-...) tidak ditemukan di pesan/catatan webhook.",
      });
    }

    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    };

    const lookupRes = await fetch(
      `${url}/rest/v1/hanx_orders?order_id=eq.${encodeURIComponent(orderId)}&select=*&limit=1`,
      { method: "GET", headers }
    );

    if (!lookupRes.ok) {
      const errTxt = await lookupRes.text();
      return res.status(500).json({
        ok: false,
        error: `Gagal membaca order (${lookupRes.status}): ${errTxt}`,
      });
    }

    const rows = await lookupRes.json();
    const order = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (!order) {
      return res.status(404).json({
        ok: false,
        error: `Order ${orderId} tidak ditemukan di hanx_orders.`,
      });
    }

    const robloxUsername = String(
      order.roblox_username ||
        body.roblox_username ||
        body.robloxUsername ||
        ""
    ).trim();

    if (!robloxUsername) {
      return res.status(400).json({
        ok: false,
        error: "Username Roblox tidak tersedia pada order maupun payload.",
      });
    }

    if (String(order.status || "").toUpperCase() === "PAID" && order.key_code) {
      return res.status(200).json({
        ok: true,
        order_id: order.order_id,
        roblox_username: robloxUsername,
        key_code: order.key_code,
        expires_at: order.expires_at,
        status: "PAID",
        idempotent: true,
      });
    }

    const paidAmount = extractAmount(body);
    const expectedAmount = Number(order.amount || 0);
    if (paidAmount > 0 && expectedAmount > 0 && paidAmount < expectedAmount) {
      return res.status(400).json({
        ok: false,
        error: `Nominal pembayaran (${paidAmount}) kurang dari tagihan (${expectedAmount}).`,
      });
    }

    const days = Math.max(1, parseInt(order.days || order.duration_days, 10) || 1);
    const keyCode = order.key_code || makeKeyCode(days);

    // Biarkan expires_at null sampai di-redeem di /api/verify-key agar durasi penuh saat dipakai
    const updatePayload = {
      roblox_username: robloxUsername,
      status: "PAID",
      key_code: keyCode,
      paid_at: new Date().toISOString(),
    };

    const patchRes = await fetch(
      `${url}/rest/v1/hanx_orders?order_id=eq.${encodeURIComponent(orderId)}`,
      {
        method: "PATCH",
        headers: {
          ...headers,
          Prefer: "return=representation",
        },
        body: JSON.stringify(updatePayload),
      }
    );

    const patchText = await patchRes.text();
    if (!patchRes.ok) {
      return res.status(500).json({
        ok: false,
        error: `Gagal mengupdate status PAID (${patchRes.status}): ${patchText}`,
      });
    }

    let updatedRows = [];
    try {
      updatedRows = patchText ? JSON.parse(patchText) : [];
    } catch (_) {
      updatedRows = [];
    }
    const updatedOrder =
      Array.isArray(updatedRows) && updatedRows[0]
        ? updatedRows[0]
        : { ...order, ...updatePayload };

    return res.status(200).json({
      ok: true,
      order_id: orderId,
      roblox_username: robloxUsername,
      days,
      key_code: updatedOrder.key_code || keyCode,
      expires_at: updatedOrder.expires_at || null,
      status: "PAID",
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: (err && err.message) || "Gagal memproses webhook Saweria.",
    });
  }
};
