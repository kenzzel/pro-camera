function getTodayWIB() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

function getTimeWIB() {
  return new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
}

export default async function handler(req, res) {
  const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
  const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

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

  async function pushLog(text) {
    try {
      await redisCmd(['LPUSH', 'uhd:activity_logs', `[${getTimeWIB()} WIB] ${text}`]);
      await redisCmd(['LTRIM', 'uhd:activity_logs', 0, 29]);
    } catch (e) {}
  }

  try {
    const payload = req.method === 'GET' ? req.query : (req.body || {});
    const { action, username, type, code, bonusAmount, maxUses } = payload;
    const todayWIB = getTodayWIB();

    const cfgRes = await redisCmd(['GET', 'uhd:global_config']);
    const cfg = cfgRes.result ? JSON.parse(cfgRes.result) : {};
    const MAX_DAILY = Math.max(1, Math.min(50, Number(cfg.dailyLimit) || 5));

    // Statistik Harian & Log Aktivitas untuk Owner
    if (action === 'stats') {
      const [statsRes, logsRes, vouchersRes] = await Promise.all([
        redisCmd(['GET', `uhd:stats:${todayWIB}`]),
        redisCmd(['LRANGE', 'uhd:activity_logs', 0, 19]),
        redisCmd(['SMEMBERS', 'uhd:vouchers_list'])
      ]);
      const dayStats = statsRes.result ? JSON.parse(statsRes.result) : { photoCount: 0, videoCount: 0 };
      const logs = Array.isArray(logsRes.result) ? logsRes.result : [];
      const voucherCodes = Array.isArray(vouchersRes.result) ? vouchersRes.result : [];

      let vouchers = [];
      if (voucherCodes.length > 0) {
        const vKeys = voucherCodes.map(c => `uhd:voucher:${c}`);
        const vVals = await redisCmd(['MGET', ...vKeys]);
        if (Array.isArray(vVals.result)) {
          vouchers = vVals.result.filter(Boolean).map(v => JSON.parse(v));
        }
      }

      return res.status(200).json({
        todayWIB,
        photoCount: dayStats.photoCount || 0,
        videoCount: dayStats.videoCount || 0,
        logs,
        vouchers
      });
    }

    // Buat Kode Voucher (Owner)
    if (action === 'create_voucher') {
      const cleanCode = (code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const bonus = Math.max(1, Math.min(50, Number(bonusAmount) || 5));
      const limitUses = Math.max(1, Math.min(500, Number(maxUses) || 10));

      if (cleanCode.length < 3) {
        return res.status(400).json({ error: 'Kode voucher minimal 3 karakter.' });
      }
      const voucherObj = {
        code: cleanCode,
        bonus,
        maxUses: limitUses,
        usedBy: []
      };
      await Promise.all([
        redisCmd(['SET', `uhd:voucher:${cleanCode}`, JSON.stringify(voucherObj)]),
        redisCmd(['SADD', 'uhd:vouchers_list', cleanCode]),
        pushLog(`Owner membuat voucher ${cleanCode} (+${bonus} kuota)`)
      ]);
      return res.status(200).json({ ok: true, voucher: voucherObj });
    }

    // Hapus Kode Voucher (Owner)
    if (action === 'delete_voucher') {
      const cleanCode = (code || '').trim().toUpperCase();
      await Promise.all([
        redisCmd(['DEL', `uhd:voucher:${cleanCode}`]),
        redisCmd(['SREM', 'uhd:vouchers_list', cleanCode])
      ]);
      return res.status(200).json({ ok: true });
    }

    // Daftar Semua Akun (Owner)
    if (action === 'list') {
      const membersRes = await redisCmd(['SMEMBERS', 'uhd:accounts_list']);
      const usernames = Array.isArray(membersRes.result) ? membersRes.result : [];

      if (usernames.length === 0) {
        return res.status(200).json({ accounts: [], dailyLimit: MAX_DAILY });
      }

      const keys = usernames.map(u => `uhd:account:${u}`);
      const valuesRes = await redisCmd(['MGET', ...keys]);
      const rawList = Array.isArray(valuesRes.result) ? valuesRes.result : [];

      const accounts = [];
      for (const item of rawList) {
        if (!item) continue;
        const acc = JSON.parse(item);
        if (acc.lastResetDate !== todayWIB) {
          acc.usedPhoto = 0;
          acc.usedVideo = 0;
          acc.bonusPhoto = 0;
          acc.bonusVideo = 0;
          acc.lastResetDate = todayWIB;
          await redisCmd(['SET', `uhd:account:${acc.username}`, JSON.stringify(acc)]);
        }
        const capP = MAX_DAILY + (acc.bonusPhoto || 0);
        const capV = MAX_DAILY + (acc.bonusVideo || 0);
        accounts.push({
          username: acc.username,
          remPhoto: Math.max(0, capP - (acc.usedPhoto || 0)),
          remVideo: Math.max(0, capV - (acc.usedVideo || 0)),
          blocked: !!acc.blocked,
          createdAt: acc.createdAt || null
        });
      }

      accounts.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json({ accounts, dailyLimit: MAX_DAILY });
    }

    // Reset Semua Akun Sekaligus (Owner)
    if (action === 'reset_all') {
      const membersRes = await redisCmd(['SMEMBERS', 'uhd:accounts_list']);
      const usernames = Array.isArray(membersRes.result) ? membersRes.result : [];
      if (usernames.length > 0) {
        const keys = usernames.map(u => `uhd:account:${u}`);
        const valuesRes = await redisCmd(['MGET', ...keys]);
        const rawList = Array.isArray(valuesRes.result) ? valuesRes.result : [];
        for (const item of rawList) {
          if (!item) continue;
          const acc = JSON.parse(item);
          acc.usedPhoto = 0;
          acc.usedVideo = 0;
          acc.lastResetDate = todayWIB;
          await redisCmd(['SET', `uhd:account:${acc.username}`, JSON.stringify(acc)]);
        }
      }
      await pushLog('Owner mereset kuota seluruh akun');
      return res.status(200).json({ ok: true });
    }

    const cleanUser = (username || '').trim().toLowerCase();
    if (!cleanUser) return res.status(400).json({ error: 'Akun belum login' });

    const accountKey = `uhd:account:${cleanUser}`;
    const existing = await redisCmd(['GET', accountKey]);
    if (!existing.result) {
      return res.status(404).json({ error: 'Akun tidak ditemukan di database' });
    }

    const acc = JSON.parse(existing.result);
    let changed = false;

    if (acc.lastResetDate !== todayWIB) {
      acc.usedPhoto = 0;
      acc.usedVideo = 0;
      acc.bonusPhoto = 0;
      acc.bonusVideo = 0;
      acc.lastResetDate = todayWIB;
      changed = true;
    }

    if (action === 'toggle_block') {
      acc.blocked = !acc.blocked;
      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`Owner ${acc.blocked ? 'memblokir' : 'membuka blokir'} akun @${acc.username}`)
      ]);
      return res.status(200).json({ ok: true, blocked: acc.blocked });
    }

    if (acc.blocked && action !== 'delete' && action !== 'reset') {
      return res.status(403).json({ error: 'Akun Anda telah diblokir oleh Owner.', blocked: true });
    }

    if (action === 'redeem') {
      const cleanCode = (code || '').trim().toUpperCase();
      if (!cleanCode) return res.status(400).json({ error: 'Masukkan kode voucher.' });

      const vRaw = await redisCmd(['GET', `uhd:voucher:${cleanCode}`]);
      if (!vRaw.result) return res.status(404).json({ error: 'Kode voucher tidak ditemukan atau kedaluwarsa.' });

      const voucher = JSON.parse(vRaw.result);
      voucher.usedBy = Array.isArray(voucher.usedBy) ? voucher.usedBy : [];

      if (voucher.usedBy.includes(cleanUser)) {
        return res.status(400).json({ error: 'Akun Anda sudah pernah menukarkan voucher ini.' });
      }
      if (voucher.usedBy.length >= (voucher.maxUses || 10)) {
        return res.status(400).json({ error: 'Kuota penukaran voucher ini sudah habis.' });
      }

      voucher.usedBy.push(cleanUser);
      acc.bonusPhoto = (acc.bonusPhoto || 0) + (voucher.bonus || 5);
      acc.bonusVideo = (acc.bonusVideo || 0) + (voucher.bonus || 5);

      await Promise.all([
        redisCmd(['SET', `uhd:voucher:${cleanCode}`, JSON.stringify(voucher)]),
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`@${cleanUser} menukar voucher ${cleanCode} (+${voucher.bonus} kuota)`)
      ]);

      const capP = MAX_DAILY + acc.bonusPhoto;
      const capV = MAX_DAILY + acc.bonusVideo;
      return res.status(200).json({
        ok: true,
        bonus: voucher.bonus,
        remPhoto: Math.max(0, capP - (acc.usedPhoto || 0)),
        remVideo: Math.max(0, capV - (acc.usedVideo || 0))
      });
    }

    const totalPhotoCap = MAX_DAILY + (acc.bonusPhoto || 0);
    const totalVideoCap = MAX_DAILY + (acc.bonusVideo || 0);

    if (action === 'status' || req.method === 'GET') {
      if (changed) await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
      return res.status(200).json({
        username: acc.username,
        dailyLimit: MAX_DAILY,
        remPhoto: Math.max(0, totalPhotoCap - (acc.usedPhoto || 0)),
        remVideo: Math.max(0, totalVideoCap - (acc.usedVideo || 0))
      });
    }

    if (action === 'consume') {
      const isVideo = type === 'video';
      const usedNow = isVideo ? (acc.usedVideo || 0) : (acc.usedPhoto || 0);
      const capNow = isVideo ? totalVideoCap : totalPhotoCap;

      if (usedNow >= capNow) {
        if (changed) await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
        return res.status(403).json({ error: 'Limit harian sudah habis (reset pukul 00:00 WIB)', remaining: 0, dailyLimit: MAX_DAILY });
      }

      if (isVideo) acc.usedVideo = usedNow + 1;
      else acc.usedPhoto = usedNow + 1;

      const statsKey = `uhd:stats:${todayWIB}`;
      const statsRaw = await redisCmd(['GET', statsKey]);
      const dayStats = statsRaw.result ? JSON.parse(statsRaw.result) : { photoCount: 0, videoCount: 0 };
      if (isVideo) dayStats.videoCount = (dayStats.videoCount || 0) + 1;
      else dayStats.photoCount = (dayStats.photoCount || 0) + 1;

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        redisCmd(['SET', statsKey, JSON.stringify(dayStats)]),
        pushLog(`@${cleanUser} memproses ${isVideo ? 'HD Video' : 'HD Foto'}`)
      ]);

      return res.status(200).json({
        remaining: Math.max(0, capNow - (usedNow + 1)),
        dailyLimit: MAX_DAILY
      });
    }

    if (action === 'reset') {
      acc.usedPhoto = 0;
      acc.usedVideo = 0;
      acc.lastResetDate = todayWIB;
      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`Owner mereset kuota @${acc.username}`)
      ]);
      return res.status(200).json({ ok: true, username: acc.username, dailyLimit: MAX_DAILY, remPhoto: totalPhotoCap, remVideo: totalVideoCap });
    }

    if (action === 'delete') {
      await Promise.all([
        redisCmd(['DEL', accountKey]),
        redisCmd(['SREM', 'uhd:accounts_list', cleanUser]),
        pushLog(`Owner menghapus akun @${cleanUser}`)
      ]);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'Action tidak valid' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
