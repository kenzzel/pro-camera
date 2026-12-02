export default async function handler(req, res) {
  const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
  const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

  const defaultConfig = {
    apiKey: process.env.AI_API_KEY || 'ht-sUTeg9S_d-OFnrWOBpthlv4TsrpIXAON9p2Sx_olfno',
    model: 'blenger/deepseek-v4.1-flash',
    mainPin: process.env.OWNER_PIN || 'kenzz2026',
    ownerWhatsappUrl: process.env.OWNER_WHATSAPP_URL || 'https://wa.me/kenzzstore57',
    waMessageTemplate: 'Halo Owner kenzz, saya butuh bantuan / akses PIN / voucher kuota Ultra-HD Studio.',
    requirePin: true,
    allowRegister: true,
    dailyLimit: 5,
    siteOpen: true,
    maintenanceMsg: 'Website sedang dalam pemeliharaan oleh Owner. Silakan kembali beberapa saat lagi.',
    announcement: '',
    enablePotret: true,
    enableHdPhoto: true,
    enableHdVideo: true,
    defaultWatermark: 'Ultra-HD by kenzz'
  };

  if (!REDIS_URL || !REDIS_TOKEN) {
    if (req.method === 'GET') {
      return res.status(200).json({
        ...defaultConfig,
        dbConnected: false,
        dbError: 'UPSTASH_REDIS_REST_URL atau UPSTASH_REDIS_REST_TOKEN belum diatur di Vercel.'
      });
    }
    return res.status(500).json({
      error: 'Database belum terhubung. Pasang UPSTASH_REDIS_REST_URL dan UPSTASH_REDIS_REST_TOKEN di Vercel.'
    });
  }

  const redisCmd = async (commandArray) => {
    const r = await fetch(`${REDIS_URL}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${REDIS_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(commandArray)
    });
    return r.json();
  };

  const normalizeWaUrl = (raw) => {
    const val = String(raw || '').trim();
    if (!val) return 'https://wa.me/kenzzstore57';
    if (val.startsWith('http://') || val.startsWith('https://')) return val;
    if (/^[0-9+]+$/.test(val)) {
      let num = val.replace(/[^0-9]/g, '');
      if (num.startsWith('0')) num = '62' + num.slice(1);
      return `https://wa.me/${num}`;
    }
    return `https://wa.me/${val.replace(/^@/, '')}`;
  };

  try {
    if (req.method === 'GET') {
      const data = await redisCmd(['GET', 'uhd:global_config']);
      const saved = data.result ? JSON.parse(data.result) : {};
      return res.status(200).json({
        ...defaultConfig,
        ...saved,
        dbConnected: true
      });
    }

    if (req.method === 'POST') {
      const currentRaw = await redisCmd(['GET', 'uhd:global_config']);
      const current = currentRaw.result ? JSON.parse(currentRaw.result) : defaultConfig;
      const body = req.body || {};

      if (body.action === 'test_connection') {
        const ping = await redisCmd(['PING']);
        return res.status(200).json({
          ok: ping.result === 'PONG',
          dbStatus: ping.result === 'PONG' ? 'Terhubung (PONG)' : 'Gagal terhubung',
          hasApiKey: Boolean((body.apiKey || current.apiKey || '').trim())
        });
      }

      const updated = {
        ...defaultConfig,
        ...current,
        apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : current.apiKey,
        model: typeof body.model === 'string' && body.model.trim() ? body.model.trim() : current.model,
        mainPin: typeof body.mainPin === 'string' && body.mainPin.trim() ? body.mainPin.trim() : current.mainPin,
        ownerWhatsappUrl: typeof body.ownerWhatsappUrl === 'string' && body.ownerWhatsappUrl.trim()
          ? normalizeWaUrl(body.ownerWhatsappUrl)
          : current.ownerWhatsappUrl,
        waMessageTemplate: typeof body.waMessageTemplate === 'string'
          ? body.waMessageTemplate.trim()
          : current.waMessageTemplate,
        requirePin: typeof body.requirePin === 'boolean' ? body.requirePin : current.requirePin,
        allowRegister: typeof body.allowRegister === 'boolean' ? body.allowRegister : current.allowRegister,
        dailyLimit: body.dailyLimit !== undefined ? Math.max(1, Math.min(50, Number(body.dailyLimit) || 5)) : current.dailyLimit,
        siteOpen: typeof body.siteOpen === 'boolean' ? body.siteOpen : current.siteOpen,
        maintenanceMsg: typeof body.maintenanceMsg === 'string' ? body.maintenanceMsg.trim() : current.maintenanceMsg,
        announcement: typeof body.announcement === 'string' ? body.announcement.trim() : current.announcement,
        enablePotret: typeof body.enablePotret === 'boolean' ? body.enablePotret : current.enablePotret,
        enableHdPhoto: typeof body.enableHdPhoto === 'boolean' ? body.enableHdPhoto : current.enableHdPhoto,
        enableHdVideo: typeof body.enableHdVideo === 'boolean' ? body.enableHdVideo : current.enableHdVideo,
        defaultWatermark: typeof body.defaultWatermark === 'string' ? body.defaultWatermark.trim() : current.defaultWatermark
      };

      await redisCmd(['SET', 'uhd:global_config', JSON.stringify(updated)]);
      return res.status(200).json({ ok: true, dbConnected: true, config: updated });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: err.message, dbConnected: false });
  }
}
