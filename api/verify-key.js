export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Hanx-Hub, X-Hanx-UserId");

  if (req.method === "OPTIONS") return res.status(200).end();

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      hasUrl: Boolean(supabaseUrl),
      hasServiceKey: Boolean(serviceKey)
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ valid: false, message: "Method not allowed" });
  }

  try {
    if (!supabaseUrl || !serviceKey) {
      return res.status(500).json({
        valid: false,
        message: "ENV Supabase belum lengkap di Vercel."
      });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const keyCode = String(body.key || body.keyCode || body.key_code || body.code || "").trim().toUpperCase();
    const username = String(body.username || body.roblox_username || "").trim();

    if (!keyCode || !username) {
      return res.status(400).json({ valid: false, message: "Key dan username wajib diisi." });
    }

    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json"
    };

    const findRes = await fetch(
      `${supabaseUrl}/rest/v1/hanx_orders?key_code=eq.${encodeURIComponent(keyCode)}&select=*&limit=1`,
      { method: "GET", headers }
    );

    if (!findRes.ok) {
      const errText = await findRes.text();
      return res.status(500).json({ valid: false, message: "DB select error: " + errText });
    }

    const rows = await findRes.json();
    const order = Array.isArray(rows) ? rows[0] : null;

    if (!order) {
      return res.status(404).json({ valid: false, message: "Key tidak ditemukan." });
    }

    const status = String(order.status || "").toLowerCase();
    if (status !== "paid" && status !== "completed" && status !== "active") {
      return res.status(400).json({ valid: false, message: "Order belum dibayar (status: " + status + ")." });
    }

    if (order.redeemed_at || order.is_redeemed) {
      return res.status(400).json({ valid: false, message: "Key sudah pernah dipakai." });
    }

    if (order.roblox_username && String(order.roblox_username).toLowerCase() !== username.toLowerCase()) {
      return res.status(403).json({ valid: false, message: "Key milik user lain: " + order.roblox_username });
    }

    const days = Number(order.duration_days || order.days || 1);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + days * 86400 * 1000).toISOString();

    const updRes = await fetch(
      `${supabaseUrl}/rest/v1/hanx_orders?id=eq.${encodeURIComponent(order.id)}`,
      {
        method: "PATCH",
        headers: { ...headers, Prefer: "return=representation" },
        body: JSON.stringify({
          redeemed_at: now.toISOString(),
          expires_at: expiresAt,
          roblox_username: order.roblox_username || username
        })
      }
    );

    if (!updRes.ok) {
      const errText = await updRes.text();
      return res.status(500).json({ valid: false, message: "DB update error: " + errText });
    }

    return res.status(200).json({
      valid: true,
      key: keyCode,
      username,
      days,
      duration_days: days,
      expires_at: expiresAt,
      message: `VIP aktif (${days} hari)`
    });
  } catch (err) {
    return res.status(500).json({
      valid: false,
      message: "Crash: " + (err && err.message ? err.message : String(err))
    });
  }
}
