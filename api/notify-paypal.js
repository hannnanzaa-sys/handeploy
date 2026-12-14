export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const {
      order_id,
      roblox_username,
      roblox_user_id,
      package_name,
      days,
      amount_usd,
      payer_email
    } = body;

    if (!order_id) {
      return res.status(400).json({ error: "order_id wajib diisi" });
    }

    const botToken = process.env.DISCORD_BOT_TOKEN;
    const ownerId = process.env.DISCORD_OWNER_ID;

    if (!botToken || !ownerId) {
      return res.status(500).json({
        error: "DISCORD_BOT_TOKEN atau DISCORD_OWNER_ID belum diset di Vercel"
      });
    }

    const discordHeaders = {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json"
    };

    // 1. Buka / ambil DM channel dengan owner
    const dmRes = await fetch("https://discord.com/api/v10/users/@me/channels", {
      method: "POST",
      headers: discordHeaders,
      body: JSON.stringify({ recipient_id: String(ownerId) })
    });

    if (!dmRes.ok) {
      const errText = await dmRes.text();
      return res.status(502).json({
        error: "Gagal membuka DM Discord ke owner",
        detail: errText
      });
    }

    const dmChannel = await dmRes.json();

    // 2. Kirim embed order PayPal + tombol ACC
    const durationText = package_name || (days ? `${days} Hari` : "VIP");
    const robloxText = roblox_username
      ? `${roblox_username}${roblox_user_id ? ` (${roblox_user_id})` : ""}`
      : "-";

    const msgRes = await fetch(`https://discord.com/api/v10/channels/${dmChannel.id}/messages`, {
      method: "POST",
      headers: discordHeaders,
      body: JSON.stringify({
        embeds: [
          {
            title: "💳 Order PayPal Baru — HANX HUB",
            color: 0x7c3aed,
            fields: [
              { name: "Order ID", value: `\`${order_id}\``, inline: true },
              { name: "Nominal", value: amount_usd ? `$${amount_usd} USD` : "-", inline: true },
              { name: "Paket / Durasi", value: durationText, inline: true },
              { name: "Roblox", value: robloxText, inline: false },
              { name: "Email / Catatan", value: payer_email || "-", inline: false }
            ],
            timestamp: new Date().toISOString()
          }
        ],
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 3, // Success (hijau)
                label: "✅ ACC Order",
                custom_id: `acc_paypal:${order_id}`
              }
            ]
          }
        ]
      })
    });

    if (!msgRes.ok) {
      const errText = await msgRes.text();
      return res.status(502).json({
        error: "Gagal mengirim pesan notifikasi ke DM Discord",
        detail: errText
      });
    }

    const sentMsg = await msgRes.json();
    return res.status(200).json({
      ok: true,
      order_id,
      message_id: sentMsg.id
    });
  } catch (err) {
    return res.status(500).json({
      error: "Internal server error",
      detail: err.message
    });
  }
}
