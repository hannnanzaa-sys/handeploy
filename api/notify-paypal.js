components: [
  {
    type: 1,
    components: [
      { type: 2, style: 3, label: "✅ ACC Order", custom_id: `acc_paypal:${orderId}` },
      { type: 2, style: 2, label: "⚠️ Tolak (TF Tidak Sesuai)", custom_id: `reject_tf_paypal:${orderId}` },
      { type: 2, style: 4, label: "🚫 Banned User", custom_id: `ban_paypal:${orderId}` }
    ]
  }
]
