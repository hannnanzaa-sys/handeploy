export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Hanx-Hub, X-Hanx-UserId");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      hasUrl: Boolean(supabaseUrl),
      hasServiceKey: Boolean(serviceKey)
    });
  }

  const deny = (status, message) =>
    res.status(status).json({
      ok: false,
      success: false,
      valid: false,
      vip: false,
      isVip: false,
      is_vip: false,
      role: "FREE",
      tier: "FREE",
      message
    });

  if (req.method !== "POST") {
    return deny(405, "Method not allowed");
  }

  try {
    if (!supabaseUrl || !serviceKey) {
      return deny(500, "ENV Supabase belum lengkap di Vercel.");
    }

    let body = {};
    if (typeof req.body === "string") {
      try {
        body = JSON.parse(req.body || "{}");
      } catch {
        return deny(400, "Format JSON request tidak valid.");
      }
    } else if (req.body && typeof req.body === "object") {
      body = req.body;
    }

    const keyCode = String(body.key || body.keyCode || body.key_code || body.code || "").trim().toUpperCase();
    const username = String(body.username || body.roblox_username || "").trim();

    if (!keyCode || !username) {
      return deny(400, "Key dan username Roblox wajib diisi.");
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
      return deny(500, "DB select error: " + errText);
    }

    const rows = await findRes.json();
    const order = Array.isArray(rows) ? rows[0] : null;

    if (!order) {
      return deny(404, "Key tidak ditemukan.");
    }

    const status = String(order.status || "").trim().toLowerCase();
    if (status !== "paid" && status !== "completed" && status !== "active") {
      return deny(400, `Order belum dibayar (status: ${status || "unknown"}).`);
    }

    if (order.expires_at && new Date(order.expires_at).getTime() <= Date.now()) {
      return deny(400, "Key sudah expired.");
    }

    if (order.redeemed_at || order.is_redeemed === true) {
      return deny(400, "Key sudah digunakan (1x pakai).");
    }

    const rawBoundUsername = order.roblox_username == null ? "" : String(order.roblox_username).trim();
    if (rawBoundUsername && rawBoundUsername.toLowerCase() !== username.toLowerCase()) {
      return deny(403, `Key terikat ke username lain (${rawBoundUsername}).`);
    }

    const rawDays = Number(order.duration_days ?? order.days ?? 1);
    const days = Number.isFinite(rawDays) && rawDays > 0 ? rawDays : 1;
    const durationSeconds = Math.round(days * 86400);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + durationSeconds * 1000).toISOString();
    const finalUsername = rawBoundUsername || username;

    const filterUsername = rawBoundUsername
      ? `&roblox_username=eq.${encodeURIComponent(rawBoundUsername)}`
      : `&or=(roblox_username.is.null,roblox_username.eq.)`;

    const updRes = await fetch(
      `${supabaseUrl}/rest/v1/hanx_orders?id=eq.${encodeURIComponent(order.id)}&redeemed_at=is.null${filterUsername}`,
      {
        method: "PATCH",
        headers: { ...headers, Prefer: "return=representation" },
        body: JSON.stringify({
          roblox_username: finalUsername,
          redeemed_at: now.toISOString(),
          expires_at: expiresAt
        })
      }
    );

    if (!updRes.ok) {
      const errText = await updRes.text();
      return deny(500, "DB update error: " + errText);
    }

    const updatedRows = await updRes.json();
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      return deny(409, "Key sedang diproses atau sudah terpakai.");
    }

    return res.status(200).json({
      ok: true,
      success: true,
      valid: true,
      vip: true,
      isVip: true,
      is_vip: true,
      role: "VIP",
      tier: "VIP",
      key: keyCode,
      username: finalUsername,
      days,
      duration_days: days,
      durationSeconds,
      duration_seconds: durationSeconds,
      expires_at: expiresAt,
      message: `VIP aktif (${days} hari) untuk ${finalUsername}`
    });
  } catch (err) {
    return deny(500, "Crash: " + (err && err.message ? err.message : String(err)));
  }
}
