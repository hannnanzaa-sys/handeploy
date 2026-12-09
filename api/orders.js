function getEnvConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ""
  ).replace(/\/+$/, "");

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

  return { url, serviceKey };
}

function calcPrice(days) {
  const raw = Number(days);
  const d = Number.isFinite(raw)
    ? Math.max(1, Math.min(365, Math.floor(raw)))
    : 1;

  const base = d * 2000;
  let discountPct = 0;
  if (d >= 30) discountPct = 40;
  else if (d >= 14) discountPct = 30;
  else if (d >= 7) discountPct = 20;
  else if (d >= 3) discountPct = 10;

  const discountAmount = Math.round((base * discountPct) / 100);
  const totalPrice = Math.max(2000, base - discountAmount);
  return { days: d, base, discountPct, discountAmount, totalPrice };
}

function makeOrderId() {
  const partA = Date.now().toString(36).toUpperCase();
  const partB = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `HXORD-${partA}-${partB}`;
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

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    const { url, serviceKey } = getEnvConfig();
    if (!url || !serviceKey) {
      return res.status(500).json({
        ok: false,
        error: "SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum di-set di Vercel.",
      });
    }

    const body = parseJsonBody(req);
    const robloxUsername = String(
      body.roblox_username || body.robloxUsername || body.username || ""
    ).trim();

    if (!robloxUsername) {
      return res.status(400).json({
        ok: false,
        error: "Username Roblox wajib diisi.",
      });
    }

    if (!/^[A-Za-z0-9_]{3,20}$/.test(robloxUsername)) {
      return res.status(400).json({
        ok: false,
        error: "Format username Roblox tidak valid (3–20 karakter huruf, angka, atau _).",
      });
    }

    const email = body.email ? String(body.email).trim() : null;
    const rawMethod = String(body.payment_method || "SAWERIA").trim().toUpperCase();
    const paymentMethod = rawMethod || "SAWERIA";
    const pricing = calcPrice(body.days);
    const orderId = makeOrderId();

    const insertPayload = {
      order_id: orderId,
      roblox_username: robloxUsername,
      email,
      days: pricing.days,
      amount: pricing.totalPrice,
      payment_method: paymentMethod,
      status: "PENDING",
    };

    const dbRes = await fetch(`${url}/rest/v1/hanx_orders`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(insertPayload),
    });

    const rawText = await dbRes.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch (_) {
      parsed = null;
    }

    if (!dbRes.ok) {
      return res.status(500).json({
        ok: false,
        error: `Gagal menyimpan order ke hanx_orders (${dbRes.status}): ${rawText}`,
      });
    }

    const row = Array.isArray(parsed) && parsed[0] ? parsed[0] : insertPayload;
    return res.status(200).json({
      ok: true,
      order: row,
      order_id: row.order_id || orderId,
      roblox_username: row.roblox_username || robloxUsername,
      days: pricing.days,
      base_price: pricing.base,
      discount_pct: pricing.discountPct,
      discount_amount: pricing.discountAmount,
      amount: pricing.totalPrice,
      status: row.status || "PENDING",
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: (err && err.message) || "Gagal membuat order.",
    });
  }
};
