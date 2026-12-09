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

  if (req.method !== "POST") {
    return res.status(405).json({
      ok: false,
      success: false,
      valid: false,
      vip: false,
      isVip: false,
      is_vip: false,
      role: "FREE",
      message: "Method not allowed"
    });
  }

  try {
    if (!supabaseUrl || !serviceKey) {
      return res.status(500).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "ENV Supabase belum lengkap di Vercel."
      });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const keyCode = String(body.key || body.keyCode || body.key_code || body.code || "").trim().toUpperCase();
    const username = String(body.username || body.roblox_username || "").trim();

    if (!keyCode || !username) {
      return res.status(400).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "Key dan username Roblox wajib diisi."
      });
    }

    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json"
    };

    // 1. Cari order berdasarkan key_code
    const findRes = await fetch(
      `${supabaseUrl}/rest/v1/hanx_orders?key_code=eq.${encodeURIComponent(keyCode)}&select=*&limit=1`,
      { method: "GET", headers }
    );

    if (!findRes.ok) {
      const errText = await findRes.text();
      return res.status(500).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "DB select error: " + errText
      });
    }

    const rows = await findRes.json();
    const order = Array.isArray(rows) ? rows[0] : null;

    if (!order) {
      return res.status(404).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "Key tidak ditemukan."
      });
    }

    // 2. Cek status pembayaran
    const status = String(order.status || "").toLowerCase();
    if (status !== "paid" && status !== "completed" && status !== "active") {
      return res.status(400).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "Order belum dibayar (status: " + status + ")."
      });
    }

    // 3. Tolak jika sudah expired
    if (order.expires_at && new Date(order.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "Key sudah expired."
      });
    }

    // 4. Tolak jika sudah pernah di-redeem (1x pakai)
    if (order.redeemed_at || order.is_redeemed === true) {
      return res.status(400).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "Key sudah digunakan (1x pakai)."
      });
    }

    // 5. Cek binding username Roblox (anti double akun)
    const boundUsername = String(order.roblox_username || "").trim();
    if (boundUsername && boundUsername.toLowerCase() !== username.toLowerCase()) {
      return res.status(403).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "Key terikat ke username lain (" + boundUsername + ")."
      });
    }

    const days = Number(order.duration_days || order.days || 1);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + days * 86400 * 1000).toISOString();

    // 6. Atomic conditional PATCH: hanya sukses jika belum di-redeem
    const filterUsername = boundUsername
      ? `&roblox_username=eq.${encodeURIComponent(boundUsername)}`
      : `&roblox_username=is.null`;

    const updRes = await fetch(
      `${supabaseUrl}/rest/v1/hanx_orders?id=eq.${encodeURIComponent(order.id)}&redeemed_at=is.null${filterUsername}`,
      {
        method: "PATCH",
        headers: { ...headers, Prefer: "return=representation" },
        body: JSON.stringify({
          roblox_username: boundUsername || username,
          redeemed_at: now.toISOString(),
          expires_at: expiresAt
        })
      }
    );

    if (!updRes.ok) {
      const errText = await updRes.text();
      return res.status(500).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "DB update error: " + errText
      });
    }

    const updatedRows = await updRes.json();
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      return res.status(409).json({
        ok: false,
        success: false,
        valid: false,
        vip: false,
        isVip: false,
        is_vip: false,
        role: "FREE",
        message: "Key sedang diproses atau sudah terpakai."
      });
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
      username: boundUsername || username,
      days,
      duration_days: days,
      expires_at: expiresAt,
      message: `VIP aktif (${days} hari) untuk ${boundUsername || username}`
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      success: false,
      valid: false,
      vip: false,
      isVip: false,
      is_vip: false,
      role: "FREE",
      message: "Crash: " + (err && err.message ? err.message : String(err))
    });
  }
}
