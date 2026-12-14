export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const {
      order_id,
      roblox_username,
      roblox_user_id,
      package_name,
      days,
      amount_usd,
      payer_email
    } = req.body || {};

    if (!order_id) {
      return res.status(400).json({ error: "order_id wajib diisi" });
    }

    const botToken = process.env.DISCORD_BOT_TOKEN;
    const ownerId = process.env.DISCORD_OWNER_ID;

    if (!botToken || !ownerId) {
      return res.status(500).json({ error: "DISCORD_BOT_TOKEN atau DISCORD_OWNER_ID belum diset" });
    }

    // 1. Buat / ambil channel DM dengan owner
    const dmRes = await fetch("https://discord.com/api/v10/users/@me/channels", {
      method: "POST",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ recipient_id: ownerId })
    });

    if (!dmRes.ok) {
      const errText = await dmRes.text();
      return res.status(500).json({ error: "Gagal membuka DM Discord", detail: errText });
    }

    const dmChannel = await dmRes.json();

    // 2. Kirim notifikasi order PayPal + tombol ACC
    const msgRes = await fetch(`https://discord.com/api/v10/channels/${dmChannel.id}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        embeds: [
          {
            title: "💳 Order PayPal Baru — HANX HUB",
            color: 0x7c3aed,
            fields: [
              { name: "Order ID", value: `\`${order_id}\``, inline: true },
              { name: "Nominal", value: amount_usd ? `$${amount_usd} USD` : "-", inline: true },
              { name: "Paket / Durasi", value: package_name || (days ? `${days} Hari` : "VIP"), inline: true },
              { name: "Roblox", value: roblox_username ? `${roblox_username} (${roblox_user_id || "-"})` : "-", inline: false },
              { name: "Email PayPal", value: payer_email || "-", inline: false }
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
                style: 3,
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
      return res.status(500).json({ error: "Gagal mengirim pesan DM Discord", detail: errText });
    }

    const sentMsg = await msgRes.json();
    return res.status(200).json({ ok: true, message_id: sentMsg.id });
  } catch (err) {
    return res.status(500).json({ error: "Internal error", detail: err.message });
  }
}
