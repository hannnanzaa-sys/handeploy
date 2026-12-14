import nacl from "tweetnacl";
import { createClient } from "@supabase/supabase-js";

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

  // PING dari Discord saat verifikasi Interactions Endpoint URL
  if (payload.type === 1) {
    return res.status(200).json({ type: 1 });
  }

  // Klik tombol ACC
  if (payload.type === 3 && payload.data?.custom_id?.startsWith("acc_paypal:")) {
    const callerId = payload.member?.user?.id || payload.user?.id;
    const ownerId = process.env.DISCORD_OWNER_ID;

    if (ownerId && callerId !== ownerId) {
      return res.status(200).json({
        type: 4,
        data: {
          content: "❌ Hanya owner yang bisa meng-ACC order ini.",
          flags: 64
        }
      });
    }

    const orderId = payload.data.custom_id.replace("acc_paypal:", "");
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      return res.status(200).json({
        type: 4,
        data: {
          content: "⚠️ Konfigurasi Supabase di Vercel belum lengkap.",
          flags: 64
        }
      });
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Update status order menjadi paid/approved (sesuaikan nama kolom/tabel jika berbeda)
    const { error } = await supabase
      .from("hanx_orders")
      .update({ status: "paid" })
      .eq("order_id", orderId);

    if (error) {
      return res.status(200).json({
        type: 4,
        data: {
          content: `❌ Gagal update order \`${orderId}\`: ${error.message}`,
          flags: 64
        }
      });
    }

    // Update pesan DM: hilangkan tombol ACC dan beri tanda sudah di-ACC
    const existingEmbed = payload.message?.embeds?.[0] || {};
    return res.status(200).json({
      type: 7,
      data: {
        embeds: [
          {
            ...existingEmbed,
            color: 0x16a34a,
            footer: { text: `✅ Di-ACC oleh owner • Order ${orderId}` }
          }
        ],
        components: []
      }
    });
  }

  return res.status(400).send("Unhandled interaction");
}
