export default async function handler(req, res) {
  const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
  const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

  const defaultConfig = {
    apiKey: 'ht-sUTeg9S_d-OFnrWOBpthlv4TsrpIXAON9p2Sx_olfno',
    model: 'blenger/deepseek-v4.1-flash',
    mainPin: 'kenzz2026',
    dailyLimit: 5,
    siteOpen: true,
    maintenanceMsg: 'Website sedang dalam pemeliharaan oleh Owner. Silakan kembali beberapa saat lagi.',
    announcement: '',
    enablePotret: true,
    enableHdPhoto: true,
    enableHdVideo: true,
    defaultWatermark: 'Ultra-HD by kenzz'
  };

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

  try {
    if (req.method === 'GET') {
      const data = await redisCmd(['GET', 'uhd:global_config']);
      if (!data.result) return res.status(200).json(defaultConfig);
      return res.status(200).json({ ...defaultConfig, ...JSON.parse(data.result) });
    }

    if (req.method === 'POST') {
      const currentRaw = await redisCmd(['GET', 'uhd:global_config']);
      const current = currentRaw.result ? JSON.parse(currentRaw.result) : defaultConfig;
      const body = req.body || {};

      const updated = {
        ...defaultConfig,
        ...current,
        apiKey: typeof body.apiKey === 'string' ? body.apiKey.trim() : current.apiKey,
        model: typeof body.model === 'string' && body.model.trim() ? body.model.trim() : current.model,
        mainPin: typeof body.mainPin === 'string' && body.mainPin.trim() ? body.mainPin.trim() : current.mainPin,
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
      return res.status(200).json({ ok: true, config: updated });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
