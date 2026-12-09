const { createClient } = require("@supabase/supabase-js");

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Hanx-Hub, X-Hanx-UserId");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ valid: false, message: "Method not allowed" });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const keyCode = String(body.key || body.keyCode || body.key_code || body.code || "").trim().toUpperCase();
    const username = String(body.username || body.roblox_username || "").trim();
    const singleUse = body.singleUse !== false;

    if (!keyCode || !username) {
      return res.status(400).json({ valid: false, message: "Key dan username Roblox wajib diisi." });
    }

    const { data, error } = await supabase.rpc("hanx_redeem_key", {
      p_key_code: keyCode,
      p_username: username,
      p_single_use: singleUse
    });

    if (error) {
      console.error("Supabase RPC error:", error);
      return res.status(500).json({ valid: false, message: error.message });
    }

    if (!data || data.valid !== true) {
      return res.status(400).json({ valid: false, message: (data && data.message) || "Key tidak valid." });
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error("Verify key crash:", err);
    return res.status(500).json({ valid: false, message: err.message || "Internal Server Error" });
  }
};
