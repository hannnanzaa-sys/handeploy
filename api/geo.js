export default function handler(req, res) {
  const country = String(
    req.headers['x-vercel-ip-country'] ||
    req.headers['x-country-code'] ||
    ''
  ).trim().toUpperCase();

  const lang = country === 'ID' ? 'id' : 'en';

  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    ok: true,
    country: country || null,
    lang
  });
}
