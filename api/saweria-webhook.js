// api/saweria-webhook.js
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY; // PENTING: pakai service_role

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = req.body;

    // Saweria biasanya kirim data seperti ini (cek di dokumentasi Saweria)
    // Sesuaikan field-nya sesuai yang dikirim Saweria
    const {
      id,                  // transaction id
      amount_raw,          // nominal
      donator_name,
      message,             // di sini biasanya ada Order ID
      status               // "success" / "paid"
    } = body;

    // Ambil Order ID dari message (karena user diminta tempel Order ID di pesan)
    const orderIdMatch = (message || '').match(/(HX[A-Z0-9\-]+|ORD[A-Z0-9\-]+|HANX[A-Z0-9\-]+)/i);
    const orderId = orderIdMatch ? orderIdMatch[0].toUpperCase() : null;

    if (!orderId) {
      console.log('Order ID tidak ditemukan di message:', message);
      return res.status(200).json({ ok: true, note: 'No order_id found' });
    }

    // Cek apakah status sukses
    const isPaid = ['success', 'paid', 'settlement', 'completed'].includes(String(status || '').toLowerCase());

    if (!isPaid) {
      return res.status(200).json({ ok: true, note: 'Not paid yet' });
    }

    // Panggil function generate key di Supabase
    const { data, error } = await supabase.rpc('generate_vip_key_for_order', {
      p_order_id: orderId
    });

    if (error) {
      console.error('Supabase error:', error);
      return res.status(500).json({ error: error.message });
    }

    console.log('Key generated for order:', orderId, data);
    return res.status(200).json({ ok: true, key: data });

  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
