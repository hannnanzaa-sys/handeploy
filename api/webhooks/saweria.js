function getEnvConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ""
  ).replace(/\/+$/, "");

  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";

  return { url, key };
}

function extractOrderId(body) {
  const src = body && typeof body === "object" ? body : {};
  const nested = src.data && typeof src.data === "object" ? src.data : {};
  const candidates = [
    src.message,
    src.note,
    src.comment,
    src.order_id,
    src.orderId,
    src.order_code,
    src.orderCode,
    nested.message,
    nested.note,
    nested.order_id,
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

async function sbFetch(url, key, path, options = {}) {
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text };
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    const { url, key } = getEnvConfig();
    if (!url || !key) {
      return res.status(500).json({
        ok: false,
        error: "SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum di-set di Vercel.",
      });
    }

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

    const orderCode = extractOrderId(body);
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

    const encodedCode = encodeURIComponent(orderCode);
    const lookup = await sbFetch(
      url,
      key,
      `hanx_orders?order_id=eq.${encodedCode}&select=*&limit=1`,
      { method: "GET" }
    );

    if (!lookup.ok) {
      return res.status(500).json({
        ok: false,
        error: `Supabase lookup error (${lookup.status}): ${lookup.text}`,
      });
    }

    const order = Array.isArray(lookup.json) ? lookup.json[0] : null;
    if (!order) {
      return res.status(404).json({
        ok: false,
        error: `Order ${orderCode} tidak ditemukan di hanx_orders.`,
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
    const nowIso = new Date().toISOString();
    const expiresAt =
      order.expires_at ||
      new Date(Date.now() + days * 86400 * 1000).toISOString();

    const patchFields = {
      status: "PAID",
      paid_at: order.paid_at || nowIso,
      key_code: keyCode,
      expires_at: expiresAt,
    };

    let patched = await sbFetch(url, key, `hanx_orders?order_id=eq.${encodedCode}`, {
      method: "PATCH",
      body: JSON.stringify(patchFields),
    });

    if (!patched.ok && /paid_at|expires_at/i.test(patched.text || "")) {
      patched = await sbFetch(url, key, `hanx_orders?order_id=eq.${encodedCode}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "PAID",
          key_code: keyCode,
        }),
      });
    }

    if (!patched.ok) {
      return res.status(500).json({
        ok: false,
        error: `Supabase update error (${patched.status}): ${patched.text}`,
      });
    }

    const updated =
      Array.isArray(patched.json) && patched.json[0]
        ? patched.json[0]
        : { ...order, status: "PAID", paid_at: patchFields.paid_at, key_code: keyCode, expires_at: expiresAt };

    return res.status(200).json({
      ok: true,
      order_id: updated.order_id || orderCode,
      status: updated.status,
      key_code: updated.key_code,
      roblox_username: updated.roblox_username || updated.bound_username || "",
      days,
      expires_at: updated.expires_at || expiresAt,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: (err && err.message) || "Unhandled webhook error",
    });
  }
};
