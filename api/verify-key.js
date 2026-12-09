const { createClient } = require("@supabase/supabase-js");

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Hanx-Hub, X-Hanx-UserId");

  if (req.method === "OPTIONS") return res.status(200).end();

  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      hasUrl: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL),
      hasServiceKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ valid: false, message: "Method not allowed" });
  }

  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({
        valid: false,
        message: "ENV SUPABASE belum diset di Vercel"
      });
    }

    const supabase = createClient(supabaseUrl, supabaseKey);
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const keyCode = String(body.key || body.keyCode || body.key_code || body.code || "").trim().toUpperCase();
    const username = String(body.username || body.roblox_username || "").trim();

    if (!keyCode || !username) {
      return res.status(400).json({ valid: false, message: "Key dan username wajib diisi." });
    }

    const { data: order, error: findErr } = await supabase
      .from("hanx_orders")
      .select("*")
      .eq("key_code", keyCode)
      .maybeSingle();

    if (findErr) {
      return res.status(500).json({ valid: false, message: "DB select error: " + findErr.message });
    }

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
      return res.status(403).json({ valid: false, message: "Key terdaftar untuk user lain: " + order.roblox_username });
    }

    const days = Number(order.duration_days || order.days || 1);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + days * 86400 * 1000).toISOString();

    const { error: updErr } = await supabase
      .from("hanx_orders")
      .update({
        redeemed_at: now.toISOString(),
        expires_at: expiresAt,
        roblox_username: order.roblox_username || username
      })
      .eq("id", order.id);

    if (updErr) {
      return res.status(500).json({ valid: false, message: "DB update error: " + updErr.message });
    }

    return res.status(200).json({
      valid: true,
      key: keyCode,
      username,
      days,
      duration_days: days,
      expires_at: expiresAt,
      message: "VIP aktif (" + days + " hari)"
    });
  } catch (err) {
    return res.status(500).json({
      valid: false,
      message: "Crash: " + (err && err.message ? err.message : String(err))
    });
  }
};
