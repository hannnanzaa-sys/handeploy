import nacl from "tweetnacl";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_TIMEOUT_MS = 2200;

function getRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function verifyDiscordSignature(rawBodyBuffer, signatureHex, timestamp, publicKeyHex) {
  if (!signatureHex || !timestamp || !publicKeyHex) return false;
  try {
    const signature = Uint8Array.from(Buffer.from(signatureHex, "hex"));
    const publicKey = Uint8Array.from(Buffer.from(publicKeyHex, "hex"));
    const message = Buffer.concat([Buffer.from(timestamp, "utf8"), rawBodyBuffer]);
    return nacl.sign.detached.verify(message, signature, publicKey);
  } catch {
    return false;
  }
}

function generateVipKeyCode(days = 1) {
  const safeDays = Math.max(1, parseInt(days, 10) || 1);
  const rand = Math.random().toString(36).substring(2, 10).toUpperCase();
  return `HANX-${safeDays}D-${rand}`;
}

function getClientIpFromReq(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  const realIp = req.headers["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || "-";
}

function withTimeout(promise, ms = SUPABASE_TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Supabase timeout")), ms)
    )
  ]);
}

function upsertEmbedField(fields, name, value, inline = false) {
  const next = Array.isArray(fields) ? [...fields] : [];
  const idx = next.findIndex((f) => String(f?.name || "").toLowerCase() === name.toLowerCase());
  const entry = { name, value: String(value || "-").slice(0, 1024), inline };
  if (idx >= 0) next[idx] = entry;
  else next.push(entry);
  return next;
}

export const config = {
  api: {
    bodyParser: false
  }
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).send("Method not allowed");
  }

  const rawBody = await getRawBody(req);
  const signature = req.headers["x-signature-ed25519"];
  const timestamp = req.headers["x-signature-timestamp"];
  const publicKey = process.env.DISCORD_PUBLIC_KEY;

  if (!verifyDiscordSignature(rawBody, signature, timestamp, publicKey)) {
    return res.status(401).send("Invalid request signature");
  }

  const payload = JSON.parse(rawBody.toString("utf8"));

  if (payload.type === 1) {
    return res.status(200).json({ type: 1 });
  }

  if (payload.type === 3 && typeof payload.data?.custom_id === "string") {
    const customId = payload.data.custom_id;
    const isAcc = customId.startsWith("acc_paypal:");
    const isRejectTf = customId.startsWith("reject_tf_paypal:");
    const isBan = customId.startsWith("ban_paypal:") || customId.startsWith("delete_ban_paypal:");

    if (!isAcc && !isRejectTf && !isBan) {
      return res.status(400).send("Unhandled button custom_id");
    }

    const callerId = payload.member?.user?.id || payload.user?.id;
    const ownerId = process.env.DISCORD_OWNER_ID;

    if (ownerId && callerId !== ownerId) {
      return res.status(200).json({
        type: 4,
        data: {
          content: "❌ Hanya owner yang bisa memproses aksi order ini.",
          flags: 64
        }
      });
    }

    const orderId = customId
      .replace(/^(acc_paypal:|reject_tf_paypal:|ban_paypal:|delete_ban_paypal:)/, "")
      .trim();

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      return res.status(200).json({
        type: 4,
        data: {
          content: "⚠️ SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY di Vercel belum di-set.",
          flags: 64
        }
      });
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const existingEmbed = payload.message?.embeds?.[0] || {};
    let fields = Array.isArray(existingEmbed.fields) ? [...existingEmbed.fields] : [];

    let orderRow = null;
    try {
      const { data } = await withTimeout(
        supabase
          .from("hanx_orders")
          .select("*")
          .eq("order_id", orderId)
          .maybeSingle()
      );
      orderRow = data || null;
    } catch (_) {
      orderRow = null;
    }

    const clientIp =
      orderRow?.client_ip ||
      orderRow?.ip_address ||
      orderRow?.ip ||
      fields.find((f) => /ip/i.test(String(f?.name || "")))?.value ||
      getClientIpFromReq(req);

    const robloxUsername =
      orderRow?.roblox_username ||
      orderRow?.username ||
      fields.find((f) => /roblox/i.test(String(f?.name || "")))?.value ||
      "-";

    fields = upsertEmbedField(fields, "Detail IP", `\`${clientIp}\``, false);

    // 1. ACC ORDER
    if (isAcc) {
      const days = Math.max(1, parseInt(orderRow?.days || 3, 10) || 3);
      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + days * 86400000).toISOString();
      const keyCode = orderRow?.key_code || generateVipKeyCode(days);

      try {
        const { error } = await withTimeout(
          supabase
            .from("hanx_orders")
            .update({
              status: "PAID",
              key_code: keyCode,
              paid_at: orderRow?.paid_at || nowIso,
              expires_at: orderRow?.expires_at || expiresIso
            })
            .eq("order_id", orderId)
        );

        if (error) {
          return res.status(200).json({
            type: 4,
            data: {
              content: `❌ Gagal ACC \`${orderId}\`: ${error.message}`,
              flags: 64
            }
          });
        }
      } catch (err) {
        return res.status(200).json({
          type: 4,
          data: {
            content: `⚠️ Timeout saat ACC \`${orderId}\`: ${err.message}`,
            flags: 64
          }
        });
      }

      fields = upsertEmbedField(fields, "VIP Key", `\`${keyCode}\``, false);
      fields = upsertEmbedField(fields, "Status", "`PAID • CONFIRMED`", true);

      return res.status(200).json({
        type: 7,
        data: {
          embeds: [
            {
              ...existingEmbed,
              title: existingEmbed.title || "✅ Order Dikonfirmasi (PAID) — HANX HUB",
              color: 0x16a34a,
              fields,
              footer: {
                text: `✅ Di-ACC oleh owner • IP ${clientIp} • Order ${orderId}`
              }
            }
          ],
          components: []
        }
      });
    }

    // 2. TOLAK — TRANSFER TIDAK SESUAI (HANGUS / DITOLAK)
    if (isRejectTf) {
      try {
        const { error } = await withTimeout(
          supabase
            .from("hanx_orders")
            .update({
              status: "REJECTED_MISMATCH",
              key_code: null
            })
            .eq("order_id", orderId)
        );

        if (error) {
          return res.status(200).json({
            type: 4,
            data: {
              content: `❌ Gagal menolak TF \`${orderId}\`: ${error.message}`,
              flags: 64
            }
          });
        }
      } catch (err) {
        return res.status(200).json({
          type: 4,
          data: {
            content: `⚠️ Timeout saat tolak TF \`${orderId}\`: ${err.message}`,
            flags: 64
          }
        });
      }

      fields = upsertEmbedField(
        fields,
        "Alasan Tolak",
        "Transfer tidak sesuai nominal / catatan Order ID (hangus/ditolak)",
        false
      );
      fields = upsertEmbedField(fields, "Status", "`REJECTED • TF TIDAK SESUAI`", true);

      return res.status(200).json({
        type: 7,
        data: {
          embeds: [
            {
              ...existingEmbed,
              title: existingEmbed.title || "⚠️ Ditolak — Transfer Tidak Sesuai — HANX HUB",
              color: 0xf59e0b,
              fields,
              footer: {
                text: `⚠️ Ditolak (TF tidak sesuai) • IP ${clientIp} • Order ${orderId}`
              }
            }
          ],
          components: []
        }
      });
    }

    // 3. BANNED USER
    if (isBan) {
      try {
        await withTimeout(
          supabase
            .from("hanx_banned_users")
            .upsert(
              {
                order_id: orderId,
                roblox_username: robloxUsername !== "-" ? robloxUsername : null,
                ip_address: clientIp !== "-" ? clientIp : null,
                reason: `Banned via Discord by owner on order ${orderId}`,
                banned_at: new Date().toISOString()
              },
              { onConflict: "order_id" }
            )
        ).catch(() => {});

        const { error: updateErr } = await withTimeout(
          supabase
            .from("hanx_orders")
            .update({
              status: "BANNED",
              key_code: null
            })
            .eq("order_id", orderId)
        );

        if (updateErr) {
          return res.status(200).json({
            type: 4,
            data: {
              content: `❌ Gagal ban \`${orderId}\`: ${updateErr.message}`,
              flags: 64
            }
          });
        }
      } catch (err) {
        return res.status(200).json({
          type: 4,
          data: {
            content: `⚠️ Timeout saat ban \`${orderId}\`: ${err.message}`,
            flags: 64
          }
        });
      }

      fields = upsertEmbedField(fields, "Status", "`BANNED • BLOCKED`", true);

      return res.status(200).json({
        type: 7,
        data: {
          embeds: [
            {
              ...existingEmbed,
              title: existingEmbed.title || "🚫 User Diblokir (BANNED) — HANX HUB",
              color: 0xdc2626,
              fields,
              footer: {
                text: `🚫 BANNED oleh owner • Roblox ${robloxUsername} • IP ${clientIp} • Order ${orderId}`
              }
            }
          ],
          components: []
        }
      });
    }
  }

  return res.status(400).send("Unhandled interaction");
}
