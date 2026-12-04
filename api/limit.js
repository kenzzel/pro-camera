function getTodayWIB() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

function getTimeWIB() {
  return new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
}

const DAILY_CLAIM_PHOTO = 5;
const DAILY_CLAIM_VIDEO = 3;

export default async function handler(req, res) {
  const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
  const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

  const redisCmd = async (commandArray) => {
    const r = await fetch(`${REDIS_URL}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commandArray) }); return r.json(); };  async function pushLog(text) { try { await redisCmd(['LPUSH', 'uhd:activity_logs', `[${getTimeWIB()} WIB] ${text}`]); await redisCmd(['LTRIM', 'uhd:activity_logs', 0, 29]); } catch (e) {} }  function resolveTokenBalances(acc) { let changed = false; if (typeof acc.photoTokens !== 'number') { acc.photoTokens = Math.max(0, 5 - (acc.usedPhoto \vert{}\vert{} 0) + (acc.bonusPhoto \vert{}\vert{} 0)); changed = true; } if (typeof acc.videoTokens !== 'number') { acc.videoTokens = Math.max(0, 3 - (acc.usedVideo \vert{}\vert{} 0) + (acc.bonusVideo \vert{}\vert{} 0)); changed = true; } return changed; }  try { const payload = req.method === 'GET' ? req.query : (req.body \vert{}\vert{} {}); const { action, username, email, password, pin, type, code, bonusAmount, maxUses } = payload; const todayWIB = getTodayWIB();  const cfgRes = await redisCmd(['GET', 'uhd:global_config']); const cfg = cfgRes.result ? JSON.parse(cfgRes.result) : {}; const MAIN_PIN = cfg.mainPin \vert{}\vert{} 'kenzz2026';  // 1. STATISTIK HARIAN & LOG AKTIVITAS (OWNER) if (action === 'stats') { const [statsRes, logsRes, vouchersRes] = await Promise.all([ redisCmd(['GET', `uhd:stats:${todayWIB}`]),
        redisCmd(['LRANGE', 'uhd:activity_logs', 0, 19]),
        redisCmd(['SMEMBERS', 'uhd:vouchers_list'])
      ]);
      const dayStats = statsRes.result ? JSON.parse(statsRes.result) : { photoCount: 0, videoCount: 0 };
      const logs = Array.isArray(logsRes.result) ? logsRes.result : [];
      const voucherCodes = Array.isArray(vouchersRes.result) ? vouchersRes.result : [];

      let vouchers = [];
      if (voucherCodes.length > 0) {
        const vKeys = voucherCodes.map(c => `uhd:voucher:${c}`); const vVals = await redisCmd(['MGET', ...vKeys]); if (Array.isArray(vVals.result)) { vouchers = vVals.result.filter(Boolean).map(v => JSON.parse(v)); } }  return res.status(200).json({ todayWIB, photoCount: dayStats.photoCount \vert{}\vert{} 0, videoCount: dayStats.videoCount \vert{}\vert{} 0, logs, vouchers }); }  // 2. BUAT KODE VOUCHER TOKEN (OWNER) if (action === 'create_voucher') { const cleanCode = (code \vert{}\vert{} '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''); const bonus = Math.max(1, Math.min(500, Number(bonusAmount) \vert{}\vert{} 5)); const limitUses = Math.max(1, Math.min(500, Number(maxUses) \vert{}\vert{} 10));  if (cleanCode.length < 3) { return res.status(400).json({ error: 'Kode voucher minimal 3 karakter.' }); } const voucherObj = { code: cleanCode, bonus, maxUses: limitUses, usedBy: [] }; await Promise.all([ redisCmd(['SET', `uhd:voucher:${cleanCode}`, JSON.stringify(voucherObj)]),
        redisCmd(['SADD', 'uhd:vouchers_list', cleanCode]),
        pushLog(`Owner membuat voucher ${cleanCode} (+${bonus} Token)`) ]); return res.status(200).json({ ok: true, voucher: voucherObj }); }  // 3. HAPUS KODE VOUCHER (OWNER) if (action === 'delete_voucher') { const cleanCode = (code \vert{}\vert{} '').trim().toUpperCase(); await Promise.all([ redisCmd(['DEL', `uhd:voucher:${cleanCode}`]),
        redisCmd(['SREM', 'uhd:vouchers_list', cleanCode])
      ]);
      return res.status(200).json({ ok: true });
    }

    // 4. DAFTAR SEMUA AKUN (OWNER)
    if (action === 'list') {
      const membersRes = await redisCmd(['SMEMBERS', 'uhd:accounts_list']);
      const usernames = Array.isArray(membersRes.result) ? membersRes.result : [];

      if (usernames.length === 0) {
        return res.status(200).json({ accounts: [] });
      }

      const keys = usernames.map(u => `uhd:account:${u}`); const valuesRes = await redisCmd(['MGET', ...keys]); const rawList = Array.isArray(valuesRes.result) ? valuesRes.result : [];  const accounts = []; for (const item of rawList) { if (!item) continue; const acc = JSON.parse(item); const migrated = resolveTokenBalances(acc); if (migrated) { await redisCmd(['SET', `uhd:account:${acc.username}`, JSON.stringify(acc)]);
        }
        accounts.push({
          username: acc.username,
          photoTokens: acc.photoTokens,
          videoTokens: acc.videoTokens,
          claimedToday: acc.lastClaimDate === todayWIB,
          blocked: !!acc.blocked,
          createdAt: acc.createdAt || null
        });
      }

      accounts.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json({ accounts });
    }

    // 5. TAMBAH BONUS TOKEN KE SEMUA AKUN (OWNER)
    if (action === 'reset_all') {
      const membersRes = await redisCmd(['SMEMBERS', 'uhd:accounts_list']);
      const usernames = Array.isArray(membersRes.result) ? membersRes.result : [];
      if (usernames.length > 0) {
        const keys = usernames.map(u => `uhd:account:${u}`); const valuesRes = await redisCmd(['MGET', ...keys]); const rawList = Array.isArray(valuesRes.result) ? valuesRes.result : []; for (const item of rawList) { if (!item) continue; const acc = JSON.parse(item); resolveTokenBalances(acc); acc.photoTokens += DAILY_CLAIM_PHOTO; acc.videoTokens += DAILY_CLAIM_VIDEO; await redisCmd(['SET', `uhd:account:${acc.username}`, JSON.stringify(acc)]);
        }
      }
      await pushLog(`Owner membagikan +${DAILY_CLAIM_PHOTO} Token Foto & +${DAILY_CLAIM_VIDEO} Token Video ke semua akun`);
      return res.status(200).json({ ok: true });
    }

    // 6. LOGIN / DAFTAR / SINKRONISASI OAUTH (GOOGLE, EMAIL, GITHUB)
    const cleanUser = (username || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!cleanUser) return res.status(400).json({ error: 'Username wajib diisi' });
    const accountKey = `uhd:account:${cleanUser}`;

    // Sinkronisasi otomatis untuk akun Google / Email / GitHub
    if (action === 'oauth_sync') {
      const existingOAuth = await redisCmd(['GET', accountKey]);
      if (existingOAuth.result) {
        const acc = JSON.parse(existingOAuth.result);
        if (acc.blocked) {
          return res.status(403).json({ error: 'Akun Anda telah diblokir oleh Owner.', blocked: true });
        }
        resolveTokenBalances(acc);
        if (email && !acc.email) {
          acc.email = String(email).trim().toLowerCase();
          await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
        }
        return res.status(200).json({
          ok: true,
          username: acc.username,
          photoTokens: acc.photoTokens,
          videoTokens: acc.videoTokens
        });
      }

      const newOAuthAcc = {
        username: cleanUser,
        email: email ? String(email).trim().toLowerCase() : '',
        authProvider: 'oauth',
        photoTokens: 0,
        videoTokens: 0,
        lastClaimDate: '',
        blocked: false,
        createdAt: new Date().toISOString()
      };

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(newOAuthAcc)]),
        redisCmd(['SADD', 'uhd:accounts_list', cleanUser]),
        pushLog(`Akun Google/Email masuk: @${cleanUser}`)
      ]);

      return res.status(200).json({
        ok: true,
        username: cleanUser,
        photoTokens: 0,
        videoTokens: 0
      });
    }

    if (action === 'register') {
      if (!/^[a-z0-9_]{3,20}$/.test(cleanUser)) {
        return res.status(400).json({ error: 'Username harus 3-20 huruf kecil, angka, atau garis bawah.' });
      }
      if (!password || String(password).length < 4) {
        return res.status(400).json({ error: 'Password minimal 4 karakter.' });
      }
      if (String(pin || '').trim() !== MAIN_PIN) {
        return res.status(403).json({ error: 'PIN Akses Studio salah!' });
      }
      const checkExist = await redisCmd(['GET', accountKey]);
      if (checkExist.result) {
        return res.status(409).json({ error: 'Username sudah terdaftar. Silakan masuk akun.' });
      }

      const newAcc = {
        username: cleanUser,
        password: String(password),
        photoTokens: 0,
        videoTokens: 0,
        lastClaimDate: '',
        blocked: false,
        createdAt: new Date().toISOString()
      };

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(newAcc)]),
        redisCmd(['SADD', 'uhd:accounts_list', cleanUser]),
        pushLog(`Akun baru terdaftar: @${cleanUser}`) ]);  return res.status(200).json({ ok: true, username: cleanUser }); }  if (action === 'login') { const existing = await redisCmd(['GET', accountKey]); if (!existing.result) { return res.status(404).json({ error: 'Username belum terdaftar.' }); } const acc = JSON.parse(existing.result); if (acc.password && acc.password !== String(password)) { return res.status(401).json({ error: 'Password akun salah.' }); } if (acc.blocked) { return res.status(403).json({ error: 'Akun Anda telah diblokir oleh Owner.' }); } return res.status(200).json({ ok: true, username: cleanUser }); }  // AMBIL DATA AKUN AKTIF const existing = await redisCmd(['GET', accountKey]); if (!existing.result) { return res.status(404).json({ error: 'Akun tidak ditemukan di database' }); }  const acc = JSON.parse(existing.result); const migrated = resolveTokenBalances(acc);  if (action === 'toggle_block') { acc.blocked = !acc.blocked; await Promise.all([ redisCmd(['SET', accountKey, JSON.stringify(acc)]), pushLog(`Owner ${acc.blocked ? 'memblokir' : 'membuka blokir'} akun @${acc.username}`) ]); return res.status(200).json({ ok: true, blocked: acc.blocked }); }  if (acc.blocked && action !== 'delete' && action !== 'reset') { return res.status(403).json({ error: 'Akun Anda telah diblokir oleh Owner.', blocked: true }); }  // 7. KLAIM TOKEN HARIAN MANUAL (+5 FOTO, +3 VIDEO, TANPA BATAS AKUMULASI) if (action === 'claim_daily') { if (acc.lastClaimDate === todayWIB) { return res.status(400).json({ error: 'Token harian hari ini sudah diklaim. Kembali lagi besok pukul 00:00 WIB!', canClaimDaily: false, photoTokens: acc.photoTokens, videoTokens: acc.videoTokens }); }  acc.photoTokens += DAILY_CLAIM_PHOTO; acc.videoTokens += DAILY_CLAIM_VIDEO; acc.lastClaimDate = todayWIB;  await Promise.all([ redisCmd(['SET', accountKey, JSON.stringify(acc)]), pushLog(`@${cleanUser} klaim harian (+${DAILY_CLAIM_PHOTO} Token Foto, +${DAILY_CLAIM_VIDEO} Token Video)`)
      ]);

      return res.status(200).json({
        ok: true,
        addedPhoto: DAILY_CLAIM_PHOTO,
        addedVideo: DAILY_CLAIM_VIDEO,
        photoTokens: acc.photoTokens,
        videoTokens: acc.videoTokens,
        canClaimDaily: false
      });
    }

    // 8. TUKAR KODE VOUCHER / PROMO
    if (action === 'redeem' || action === 'redeem_voucher') {
      const cleanCode = (code || '').trim().toUpperCase();
      if (!cleanCode) return res.status(400).json({ error: 'Masukkan kode promo.' });

      const vRaw = await redisCmd(['GET', `uhd:voucher:${cleanCode}`]); if (!vRaw.result) return res.status(404).json({ error: 'Kode promo tidak ditemukan atau kedaluwarsa.' });  const voucher = JSON.parse(vRaw.result); voucher.usedBy = Array.isArray(voucher.usedBy) ? voucher.usedBy : [];  if (voucher.usedBy.includes(cleanUser)) { return res.status(400).json({ error: 'Akun Anda sudah pernah menukarkan kode promo ini.' }); } if (voucher.usedBy.length >= (voucher.maxUses \vert{}\vert{} 10)) { return res.status(400).json({ error: 'Kuota penukaran kode promo ini sudah habis.' }); }  const bonusVal = Number(voucher.bonus) \vert{}\vert{} 5; voucher.usedBy.push(cleanUser); acc.photoTokens += bonusVal; acc.videoTokens += bonusVal;  await Promise.all([ redisCmd(['SET', `uhd:voucher:${cleanCode}`, JSON.stringify(voucher)]),
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`@${cleanUser} menukar kode promo${cleanCode} (+${bonusVal} Token)`) ]);  return res.status(200).json({ ok: true, bonus: bonusVal, photoTokens: acc.photoTokens, videoTokens: acc.videoTokens }); }  // 9. CEK SALDO TOKEN AKUN if (action === 'status' \vert{}\vert{} req.method === 'GET') { if (migrated) await redisCmd(['SET', accountKey, JSON.stringify(acc)]); return res.status(200).json({ username: acc.username, photoTokens: acc.photoTokens, videoTokens: acc.videoTokens, canClaimDaily: acc.lastClaimDate !== todayWIB, dailyClaimPhoto: DAILY_CLAIM_PHOTO, dailyClaimVideo: DAILY_CLAIM_VIDEO }); }  // 10. PAKAI 1 TOKEN SAAT PROSES HD FOTO / VIDEO if (action === 'consume') { const isVideo = type === 'video'; const currentBalance = isVideo ? acc.videoTokens : acc.photoTokens;  if (currentBalance <= 0) { if (migrated) await redisCmd(['SET', accountKey, JSON.stringify(acc)]); return res.status(403).json({ error: `Token ${isVideo ? 'HD Video' : 'HD Foto'} habis (0). Klaim token harian di halaman utama!`,
          remaining: 0,
          photoTokens: acc.photoTokens,
          videoTokens: acc.videoTokens
        });
      }

      if (isVideo) acc.videoTokens -= 1;
      else acc.photoTokens -= 1;

      const statsKey = `uhd:stats:${todayWIB}`;
      const statsRaw = await redisCmd(['GET', statsKey]);
      const dayStats = statsRaw.result ? JSON.parse(statsRaw.result) : { photoCount: 0, videoCount: 0 };
      if (isVideo) dayStats.videoCount = (dayStats.videoCount || 0) + 1;
      else dayStats.photoCount = (dayStats.photoCount || 0) + 1;

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        redisCmd(['SET', statsKey, JSON.stringify(dayStats)]),
        pushLog(`@${cleanUser} memakai 1 Token${isVideo ? 'HD Video' : 'HD Foto'}`)
      ]);

      return res.status(200).json({
        remaining: isVideo ? acc.videoTokens : acc.photoTokens,
        photoTokens: acc.photoTokens,
        videoTokens: acc.videoTokens
      });
    }

    // 11. TAMBAH BONUS TOKEN KE 1 AKUN (OWNER)
    if (action === 'reset') {
      acc.photoTokens += DAILY_CLAIM_PHOTO;
      acc.videoTokens += DAILY_CLAIM_VIDEO;
      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`Owner menambahkan +${DAILY_CLAIM_PHOTO} Token Foto & +${DAILY_CLAIM_VIDEO} Token Video ke @${acc.username}`)
      ]);
      return res.status(200).json({
        ok: true,
        username: acc.username,
        photoTokens: acc.photoTokens,
        videoTokens: acc.videoTokens
      });
    }

    // 12. HAPUS AKUN (OWNER)
    if (action === 'delete') {
      await Promise.all([
        redisCmd(['DEL', accountKey]),
        redisCmd(['SREM', 'uhd:accounts_list', cleanUser]),
        pushLog(`Owner menghapus akun @${cleanUser}`) ]); return res.status(200).json({ ok: true }); }  return res.status(400).json({ error: 'Action tidak valid' }); } catch (err) { return res.status(500).json({ error: err.message }); } } ```  ---  ### 2. Kode Lengkap `index.html` Salin dan timpa seluruh isi **`index.html`** kamu dengan kode berikut (jangan lupa isi **`SUPABASE_ANON_KEY`** di bagian bawah dengan kunci `eyJ...` yang sama seperti di `login.html`):  ```html <!DOCTYPE html> <html lang="id"> <head> <meta charset="UTF-8" /> <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" /> <meta name="theme-color" content="#040609" /> <link rel="manifest" href="manifest.json" /> <link rel="icon" type="image/png" sizes="192x192" href="icon192.png" /> <link rel="icon" type="image/png" sizes="512x512" href="icon512.png" /> <link rel="apple-touch-icon" href="icon512.png" /> <title>Ultra-HD Studio — by kenzz</title> <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script> <style> :root { --bg-obsidian: #040609; --glass-panel: rgba(14, 18, 27, 0.9); --cyan: #00f0ff; --indigo: #6366f1; --platinum: #f8fafc; --muted: #94a3b8; --border-subtle: rgba(255, 255, 255, 0.1); --border-glow: rgba(0, 240, 255, 0.45); --green: #10b981; --green-light: #34d399; --blue: #3b82f6; --blue-light: #38bdf8; }  * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif; -webkit-tap-highlight-color: transparent; }  body { background-color: var(--bg-obsidian); background-image: radial-gradient(circle at 18\% 8\%, rgba(0, 240, 255, 0.1), transparent 40\%), radial-gradient(circle at 85\% 75\%, rgba(99, 102, 241, 0.12), transparent 45\%); color: var(--platinum); min-height: 100vh; display: flex; flex-direction: column; align-items: center; padding: 14px 14px 92px; }  /* Guest Gate (tampil jika belum login) */ .guest-gate-card { width: 100\%; max-width: 440px; margin: 36px auto; background: var(--glass-panel); border: 1.5px solid rgba(0, 240, 255, 0.35); border-radius: 24px; padding: 28px 22px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 14px; } .guest-gate-icon { width: 64px; height: 64px; border-radius: 18px; background: linear-gradient(135deg, rgba(0, 240, 255, 0.18), rgba(99, 102, 241, 0.25)); border: 1.5px solid rgba(0, 240, 255, 0.45); display: flex; align-items: center; justify-content: center; color: var(--cyan); } .guest-gate-card h2 { font-size: 1.15rem; font-weight: 900; color: #ffffff; } .guest-gate-card p { font-size: 0.8rem; color: #cbd5e1; line-height: 1.5; } .guest-login-btn { width: 100\%; padding: 13px 18px; border-radius: 14px; background: linear-gradient(135deg, #00f0ff 0\%, #3b82f6 100\%); color: #020617; font-size: 0.88rem; font-weight: 900; text-decoration: none; display: inline-block; }  .announcement-bar { width: 100\%; max-width: 680px; margin-bottom: 12px; padding: 10px 14px; border-radius: 14px; background: linear-gradient(135deg, rgba(0, 240, 255, 0.13), rgba(99, 102, 241, 0.18)); border: 1px solid rgba(0, 240, 255, 0.35); font-size: 0.76rem; font-weight: 700; color: #e2e8f0; display: flex; align-items: center; justify-content: space-between; gap: 10px; }  .maintenance-overlay { position: fixed; inset: 0; z-index: 9999; background: rgba(4, 6, 9, 0.96); backdrop-filter: blur(18px); display: flex; align-items: center; justify-content: center; padding: 20px; } .maintenance-box { width: 100\%; max-width: 420px; background: var(--glass-panel); border: 1.5px solid rgba(248, 113, 113, 0.45); border-radius: 22px; padding: 26px 22px; text-align: center; display: flex; flex-direction: column; gap: 12px; } .maintenance-box h2 { font-size: 1.05rem; font-weight: 800; color: #fca5a5; } .maintenance-box p { font-size: 0.82rem; color: #cbd5e1; line-height: 1.5; }  /* Header & Tombol Install App */ header { width: 100\%; max-width: 680px; display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 14px; margin-bottom: 14px; background: var(--glass-panel); border: 1.5px solid var(--border-subtle); border-radius: 18px; } .brand-title { font-size: 0.98rem; font-weight: 900; letter-spacing: 0.05em; background: linear-gradient(90deg, #ffffff 10\%, #00f0ff 65\%, #818cf8 100\%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; } .brand-sub { font-size: 0.68rem; font-weight: 700; color: var(--cyan); }  .header-right-group { display: flex; align-items: center; gap: 8px; } .install-app-btn { display: inline-flex; align-items: center; gap: 5px; font-size: 0.7rem; font-weight: 900; color: #020617; background: linear-gradient(135deg, #00f0ff 0\%, #38bdf8 100\%); border: none; padding: 7px 12px; border-radius: 999px; cursor: pointer; white-space: nowrap; box-shadow: 0 2px 12px rgba(0, 240, 255, 0.35); } .install-app-btn:active { transform: scale(0.96); }  .header-profile-pill { display: inline-flex; align-items: center; gap: 8px; background: linear-gradient(135deg, rgba(0, 240, 255, 0.14), rgba(99, 102, 241, 0.22)); border: 1.5px solid rgba(0, 240, 255, 0.45); padding: 4px 12px 4px 4px; border-radius: 999px; text-decoration: none; color: #ffffff; } .header-avatar-circle { width: 31px; height: 31px; border-radius: 50\%; background: linear-gradient(135deg, #00f0ff 0\%, #3b82f6 55\%, #6366f1 100\%); color: #020617; font-size: 0.84rem; font-weight: 900; display: flex; align-items: center; justify-content: center; overflow: hidden; flex-shrink: 0; border: 1.5px solid rgba(255, 255, 255, 0.5); } .header-avatar-circle img { width: 100\%; height: 100\%; object-fit: cover; display: block; } .header-profile-name { font-size: 0.76rem; font-weight: 800; color: #ffffff; max-width: 96px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }  /* Banner Card Install App di Dashboard */ .install-banner-card { background: linear-gradient(135deg, rgba(0, 240, 255, 0.14), rgba(59, 130, 246, 0.18)); border: 1.5px solid rgba(0, 240, 255, 0.38); border-radius: 18px; padding: 13px 15px; display: flex; align-items: center; justify-content: space-between; gap: 12px; } .install-banner-left { display: flex; align-items: center; gap: 11px; } .install-banner-icon { width: 40px; height: 40px; border-radius: 12px; background: rgba(0, 240, 255, 0.16); border: 1px solid rgba(0, 240, 255, 0.45); color: var(--cyan); display: flex; align-items: center; justify-content: center; flex-shrink: 0; } .install-banner-text strong { display: block; font-size: 0.82rem; font-weight: 900; color: #ffffff; } .install-banner-text span { display: block; font-size: 0.69rem; color: #cbd5e1; margin-top: 2px; } .install-banner-cta { background: linear-gradient(135deg, #00f0ff, #38bdf8); color: #020617; border: none; padding: 9px 14px; border-radius: 11px; font-size: 0.76rem; font-weight: 900; cursor: pointer; white-space: nowrap; flex-shrink: 0; }  .container { width: 100\%; max-width: 680px; display: flex; flex-direction: column; gap: 15px; }  /* Kartu Saldo Token & Klaim Harian Manual */ .token-wallet-card { background: var(--glass-panel); border: 1.5px solid rgba(0, 240, 255, 0.3); border-radius: 22px; padding: 16px; display: flex; flex-direction: column; gap: 12px; } .token-wallet-head { display: flex; justify-content: space-between; align-items: center; } .token-wallet-head h3 { font-size: 0.9rem; font-weight: 900; color: #ffffff; } .token-wallet-head span { font-size: 0.68rem; font-weight: 700; color: var(--cyan); background: rgba(0, 240, 255, 0.1); padding: 3px 9px; border-radius: 999px; } .token-cards-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .token-box { border-radius: 16px; padding: 13px 12px; display: flex; align-items: center; gap: 11px; } .token-box.photo { background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(6, 78, 59, 0.25)); border: 1.5px solid rgba(16, 185, 129, 0.45); } .token-box.video { background: linear-gradient(135deg, rgba(59, 130, 246, 0.16), rgba(30, 58, 138, 0.25)); border: 1.5px solid rgba(56, 189, 248, 0.45); } .token-svg-badge { width: 40px; height: 40px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; } .token-box.photo .token-svg-badge { background: rgba(16, 185, 129, 0.2); border: 1px solid rgba(52, 211, 153, 0.5); color: var(--green-light); } .token-box.video .token-svg-badge { background: rgba(59, 130, 246, 0.2); border: 1px solid rgba(56, 189, 248, 0.5); color: var(--blue-light); } .token-box-info { display: flex; flex-direction: column; gap: 2px; } .token-box-lbl { font-size: 0.68rem; font-weight: 800; color: #cbd5e1; } .token-box.photo .token-box-val { font-size: 1.25rem; font-weight: 900; color: var(--green-light); } .token-box.video .token-box-val { font-size: 1.25rem; font-weight: 900; color: var(--blue-light); }  /* Bar Klaim Harian */ .daily-claim-box { background: rgba(6, 9, 15, 0.88); border: 1px solid var(--border-subtle); border-radius: 15px; padding: 12px 13px; display: flex; align-items: center; justify-content: space-between; gap: 10px; } .daily-claim-text strong { display: block; font-size: 0.8rem; font-weight: 800; color: #ffffff; } .daily-claim-reward-row { display: flex; align-items: center; gap: 8px; margin-top: 4px; flex-wrap: wrap; } .reward-chip { display: inline-flex; align-items: center; gap: 4px; font-size: 0.68rem; font-weight: 800; padding: 3px 8px; border-radius: 999px; } .reward-chip.photo { background: rgba(16, 185, 129, 0.16); border: 1px solid rgba(52, 211, 153, 0.4); color: var(--green-light); } .reward-chip.video { background: rgba(59, 130, 246, 0.16); border: 1px solid rgba(56, 189, 248, 0.4); color: var(--blue-light); } .claim-daily-btn { background: linear-gradient(135deg, #10b981 0\%, #00f0ff 100\%); color: #020617; border: none; padding: 10px 14px; border-radius: 12px; font-size: 0.78rem; font-weight: 900; cursor: pointer; white-space: nowrap; flex-shrink: 0; } .claim-daily-btn:disabled { background: rgba(148, 163, 184, 0.18); color: var(--muted); border: 1px solid var(--border-subtle); cursor: not-allowed; } .claim-feedback-msg { font-size: 0.72rem; font-weight: 800; color: var(--green-light); text-align: center; }  /* Hero Banner Utama */ .studio-hero-banner { background: linear-gradient(135deg, rgba(0, 240, 255, 0.18) 0\%, rgba(59, 130, 246, 0.22) 50\%, rgba(99, 102, 241, 0.28) 100\%); border: 1.5px solid rgba(0, 240, 255, 0.38); border-radius: 22px; padding: 20px 18px; display: flex; align-items: center; justify-content: space-between; gap: 14px; box-shadow: 0 12px 30px rgba(0, 240, 255, 0.08); } .hero-left { display: flex; flex-direction: column; gap: 6px; } .hero-tag { display: inline-flex; align-items: center; gap: 5px; width: fit-content; background: rgba(4, 7, 14, 0.65); border: 1px solid rgba(0, 240, 255, 0.35); color: var(--cyan); font-size: 0.66rem; font-weight: 800; padding: 4px 10px; border-radius: 999px; } .hero-title { font-size: 1.28rem; font-weight: 900; color: #ffffff; letter-spacing: -0.01em; } .hero-desc { font-size: 0.74rem; color: #cbd5e1; line-height: 1.4; max-width: 310px; } .hero-cta-btn { background: linear-gradient(135deg, #00f0ff, #38bdf8); color: #020617; text-decoration: none; padding: 11px 16px; border-radius: 999px; font-size: 0.8rem; font-weight: 900; white-space: nowrap; box-shadow: 0 4px 16px rgba(0, 240, 255, 0.3); }  /* Seksi Status Mesin Studio */ .section-head-row { display: flex; justify-content: space-between; align-items: center; padding: 0 2px; } .section-head-row h3 { font-size: 0.9rem; font-weight: 800; color: #ffffff; } .section-head-row span { font-size: 0.68rem; color: var(--muted); font-weight: 600; }  .engine-status-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; } .engine-item-card { background: var(--glass-panel); border: 1px solid var(--border-subtle); border-radius: 15px; padding: 12px 13px; display: flex; align-items: center; gap: 10px; } .engine-icon { width: 34px; height: 34px; border-radius: 10px; background: rgba(0, 240, 255, 0.1); border: 1px solid rgba(0, 240, 255, 0.28); color: var(--cyan); display: flex; align-items: center; justify-content: center; flex-shrink: 0; } .engine-info strong { display: block; font-size: 0.78rem; font-weight: 800; color: #ffffff; } .engine-online-dot { display: inline-flex; align-items: center; gap: 5px; font-size: 0.68rem; font-weight: 700; color: var(--green-light); margin-top: 2px; } .engine-online-dot::before { content: ""; width: 6px; height: 6px; border-radius: 50\%; background: var(--green-light); }  /* Menu Fitur Studio */ .menu-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; } .menu-tile { background: var(--glass-panel); border: 1.5px solid rgba(0, 240, 255, 0.28); border-radius: 18px; padding: 16px 10px; text-align: center; text-decoration: none; color: #ffffff; display: flex; flex-direction: column; align-items: center; gap: 8px; } .menu-tile.disabled { opacity: 0.4; pointer-events: none; } .menu-tile-icon { width: 38px; height: 38px; border-radius: 12px; background: linear-gradient(135deg, rgba(0, 240, 255, 0.16), rgba(99, 102, 241, 0.22)); border: 1px solid rgba(0, 240, 255, 0.35); display: flex; align-items: center; justify-content: center; color: var(--cyan); } .menu-tile strong { font-size: 0.84rem; font-weight: 800; color: #ffffff; } .menu-tile span { font-size: 0.66rem; color: var(--cyan); font-weight: 700; }  /* Kartu Highlight ke Halaman Promo */ .feature-spotlight-card { background: linear-gradient(135deg, rgba(99, 102, 241, 0.2), rgba(0, 240, 255, 0.12)); border: 1.5px solid rgba(129, 140, 248, 0.38); border-radius: 20px; padding: 16px 18px; display: flex; align-items: center; justify-content: space-between; gap: 12px; text-decoration: none; color: #ffffff; } .spotlight-left { display: flex; align-items: center; gap: 12px; } .spotlight-badge-icon { width: 44px; height: 44px; border-radius: 14px; background: linear-gradient(135deg, #00f0ff, #6366f1); color: #020617; display: flex; align-items: center; justify-content: center; flex-shrink: 0; } .spotlight-text h4 { font-size: 0.9rem; font-weight: 900; color: #ffffff; } .spotlight-text p { font-size: 0.72rem; color: #cbd5e1; margin-top: 2px; line-height: 1.35; } .spotlight-arrow { width: 32px; height: 32px; border-radius: 50\%; background: rgba(255, 255, 255, 0.08); border: 1px solid var(--border-subtle); display: flex; align-items: center; justify-content: center; color: var(--cyan); font-weight: 900; flex-shrink: 0; }  /* Bottom Navigation Bar */ .bottom-nav-bar { position: fixed; bottom: 10px; left: 50\%; transform: translateX(-50\%); width: calc(100\% - 24px); max-width: 680px; z-index: 900; background: rgba(11, 15, 24, 0.94); backdrop-filter: blur(16px); border: 1.5px solid rgba(0, 240, 255, 0.26); border-radius: 22px; padding: 8px 10px; display: grid; grid-template-columns: repeat(5, 1fr); align-items: center; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55); } .bnav-item { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; text-decoration: none; color: var(--muted); font-size: 0.64rem; font-weight: 800; padding: 4px 2px; } .bnav-item.active { color: var(--cyan); } .bnav-center-btn { display: flex; flex-direction: column; align-items: center; justify-content: center; text-decoration: none; margin-top: -22px; } .bnav-center-orb { width: 48px; height: 48px; border-radius: 50\%; background: linear-gradient(135deg, #00f0ff 0\%, #3b82f6 55\%, #6366f1 100\%); color: #020617; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 18px rgba(0, 240, 255, 0.45); border: 2px solid #040609; } .bnav-center-lbl { font-size: 0.64rem; font-weight: 900; color: var(--cyan); margin-top: 3px; }  .hidden { display: none !important; } </style> </head> <body>  <div class="maintenance-overlay hidden" id="maintenanceOverlay"> <div class="maintenance-box"> <h2>Studio Sedang Ditutup Sementara</h2> <p id="maintenanceText">Website sedang dalam pemeliharaan oleh Owner.</p> </div> </div>  <header> <div> <div class="brand-title">ULTRA-HD STUDIO</div> <div class="brand-sub">AI Photo & Video Restoration</div> </div>  <div class="header-right-group"> <!-- Tombol Install App Langsung --> <button class="install-app-btn" id="installAppBtn" type="button"> <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"> <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path> <polyline points="7 10 12 15 17 10"></polyline> <line x1="12" y1="15" x2="12" y2="3"></line> </svg> <span>Install App</span> </button>  <a class="header-profile-pill hidden" id="headerProfilePill" href="profile.html" title="Buka Profil"> <span class="header-avatar-circle" id="headerAvatarCircle">U</span> <span class="header-profile-name" id="headerProfileName">@user</span> </a> </div> </header>  <div class="announcement-bar hidden" id="announcementBar"> <span id="announcementText"></span> </div>  <main class="container"> <!-- TAMPILAN TAMU / VALIDASI PWA --> <div id="guestGateCard" class="guest-gate-card hidden"> <div class="guest-gate-icon"> <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <polygon points="23 7 16 12 23 17 23 7"></polygon> <rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect> </svg> </div> <h2>Ultra-HD Studio 4K</h2> <p>Masuk ke akun Anda untuk mengelola token harian dan menjernihkan foto maupun video hingga resolusi 4K UHD.</p> <a class="guest-login-btn" href="login.html">Masuk ke Akun Studio →</a> </div>  <!-- DASHBOARD BERANDA SETELAH LOGIN --> <div id="userDashboard" class="hidden" style="display: flex; flex-direction: column; gap: 15px;">  <!-- Banner Kartu Install App di Beranda --> <section class="install-banner-card" id="installBannerCard"> <div class="install-banner-left"> <div class="install-banner-icon"> <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"> <rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect> <line x1="12" y1="18" x2="12.01" y2="18"></line> </svg> </div> <div class="install-banner-text"> <strong>Pasang Aplikasi Ultra-HD</strong> <span>Akses instan layar penuh langsung dari layar utama HP</span> </div> </div> <button class="install-banner-cta" id="installBannerBtn" type="button">Install App</button> </section>  <!-- Dompet Token & Klaim Harian Manual --> <section class="token-wallet-card"> <div class="token-wallet-head"> <h3>Dompet Token Studio</h3> <span>Akumulasi Tanpa Batas</span> </div>  <div class="token-cards-grid"> <div class="token-box photo"> <div class="token-svg-badge"> <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="#022c22" stroke-width="1.3"> <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"></path> <line x1="9" y1="6" x2="9" y2="18" stroke="#022c22" stroke-width="1.6" stroke-dasharray="2.5 2.5"></line> </svg> </div> <div class="token-box-info"> <span class="token-box-lbl">Token HD Foto</span> <span class="token-box-val" id="homePhotoTokenVal">0</span> </div> </div>  <div class="token-box video"> <div class="token-svg-badge"> <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="#082f49" stroke-width="1.3"> <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"></path> <line x1="9" y1="6" x2="9" y2="18" stroke="#082f49" stroke-width="1.6" stroke-dasharray="2.5 2.5"></line> </svg> </div> <div class="token-box-info"> <span class="token-box-lbl">Token HD Video</span> <span class="token-box-val" id="homeVideoTokenVal">0</span> </div> </div> </div>  <div class="daily-claim-box"> <div class="daily-claim-text"> <strong>Klaim Token Harian Gratis</strong> <div class="daily-claim-reward-row"> <span class="reward-chip photo"> <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"> <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"></path> </svg> +5 Foto </span> <span class="reward-chip video"> <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"> <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"></path> </svg> +3 Video </span> </div> </div> <button class="claim-daily-btn" id="claimDailyBtn" type="button">Klaim Token</button> </div>  <div class="claim-feedback-msg hidden" id="claimFeedbackMsg"></div> </section>  <!-- Hero Banner Studio --> <section class="studio-hero-banner"> <div class="hero-left"> <span class="hero-tag">AI RESTORATION 4K</span> <div class="hero-title">Jernihkan Seketika</div> <p class="hero-desc">Tingkatkan ketajaman foto buram dan video resolusi rendah hingga 4K tanpa mengubah warna asli.</p> </div> <a class="hero-cta-btn" href="hd.html">Mulai HD →</a> </section>  <!-- Status Mesin AI --> <div> <div class="section-head-row" style="margin-bottom: 9px;"> <h3>Status Mesin Studio</h3> <span>aktif otomatis</span> </div> <div class="engine-status-grid"> <div class="engine-item-card"> <div class="engine-icon"> <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline> </svg> </div> <div class="engine-info"> <strong>AI Vision</strong> <span class="engine-online-dot">Online</span> </div> </div>  <div class="engine-item-card"> <div class="engine-icon"> <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <rect x="2" y="3" width="20" height="14" rx="2"></rect> <line x1="8" y1="21" x2="16" y2="21"></line> <line x1="12" y1="17" x2="12" y2="21"></line> </svg> </div> <div class="engine-info"> <strong>WebGL 4K</strong> <span class="engine-online-dot">Online</span> </div> </div>  <div class="engine-item-card"> <div class="engine-icon"> <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <ellipse cx="12" cy="5" rx="9" ry="3"></ellipse> <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"></path> <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"></path> </svg> </div> <div class="engine-info"> <strong>Cloud Akun</strong> <span class="engine-online-dot">Online</span> </div> </div>  <div class="engine-item-card"> <div class="engine-icon"> <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <polygon points="12 2 2 7 12 12 22 7 12 2"></polygon> <polyline points="2 17 12 22 22 17"></polyline> <polyline points="2 12 12 17 22 12"></polyline> </svg> </div> <div class="engine-info"> <strong>De-Blur GPU</strong> <span class="engine-online-dot">Online</span> </div> </div> </div> </div>  <!-- Menu Layanan Studio --> <div> <div class="section-head-row" style="margin-bottom: 9px;"> <h3>Layanan Restorasi AI</h3> <span>pilih alat</span> </div> <div class="menu-grid"> <a class="menu-tile" id="menuPotret" href="potret.html"> <span class="menu-tile-icon"> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path> <circle cx="12" cy="13" r="4"></circle> </svg> </span> <strong>Potret AI</strong> <span>Kamera Studio</span> </a> <a class="menu-tile" id="menuHdPhoto" href="hd.html"> <span class="menu-tile-icon"> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <rect x="3" y="3" width="18" height="18" rx="3"></rect> <circle cx="8.5" cy="8.5" r="1.5"></circle> <polyline points="21 15 16 10 5 21"></polyline> </svg> </span> <strong>HD Foto 4K</strong> <span>1–3 Token Hijau</span> </a> <a class="menu-tile" id="menuHdVideo" href="video.html"> <span class="menu-tile-icon"> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <polygon points="23 7 16 12 23 17 23 7"></polygon> <rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect> </svg> </span> <strong>HD Video 4K</strong> <span>1 Token Biru</span> </a> </div> </div>  <!-- Kartu Highlight ke Halaman Kode Promo --> <a class="feature-spotlight-card" href="promo.html"> <div class="spotlight-left"> <div class="spotlight-badge-icon"> <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"> <path d="M20 12v10H4V12"></path> <path d="M2 7h20v5H2z"></path> <path d="M12 22V7"></path> <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"></path> <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"></path> </svg> </div> <div class="spotlight-text"> <h4>Tukar Kode Promo & Voucher</h4> <p>Klaim kode promo resmi untuk menambah saldo Token HD Foto & Video Anda.</p> </div> </div> <span class="spotlight-arrow">›</span> </a>  </div> </main>  <!-- Navigasi Bawah --> <nav class="bottom-nav-bar hidden" id="bottomNavBar"> <a class="bnav-item active" href="index.html"> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path> </svg> <span>Home</span> </a> <a class="bnav-item" href="potret.html"> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path> <circle cx="12" cy="13" r="4"></circle> </svg> <span>Potret</span> </a> <a class="bnav-center-btn" href="hd.html"> <div class="bnav-center-orb"> <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"> <rect x="3" y="3" width="18" height="18" rx="3"></rect> <circle cx="8.5" cy="8.5" r="1.5"></circle> <polyline points="21 15 16 10 5 21"></polyline> </svg> </div> <span class="bnav-center-lbl">HD Foto</span> </a> <a class="bnav-item" href="promo.html"> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <path d="M20 12v10H4V12"></path> <path d="M2 7h20v5H2z"></path> <path d="M12 22V7"></path> <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"></path> <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"></path> </svg> <span>Promo</span> </a> <a class="bnav-item" href="profile.html"> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"> <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path> <circle cx="12" cy="7" r="4"></circle> </svg> <span>Profil</span> </a> </nav>  <script> if ('serviceWorker' in navigator) { navigator.serviceWorker.register('sw.js').catch(() => {}); }  const SUPABASE_URL = 'https://lzsxuqjpuxowtywrwimt.supabase.co'; const SUPABASE_ANON_KEY = 'ISI_ANON_KEY_SUPABASE_KAMU'; const sbClient = (window.supabase && !SUPABASE_ANON_KEY.startsWith('ISI_')) ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;  let activeUsername = localStorage.getItem('uhd_account_user') \vert{}\vert{} ''; let deferredInstallPrompt = null; let globalConfig = { siteOpen: true, maintenanceMsg: 'Website sedang dalam pemeliharaan oleh Owner.', announcement: '', enablePotret: true, enableHdPhoto: true, enableHdVideo: true };  const maintenanceOverlay = document.getElementById('maintenanceOverlay'); const maintenanceText = document.getElementById('maintenanceText'); const announcementBar = document.getElementById('announcementBar'); const announcementText = document.getElementById('announcementText');  const installAppBtn = document.getElementById('installAppBtn'); const installBannerCard = document.getElementById('installBannerCard'); const installBannerBtn = document.getElementById('installBannerBtn');  const headerProfilePill = document.getElementById('headerProfilePill'); const headerAvatarCircle = document.getElementById('headerAvatarCircle'); const headerProfileName = document.getElementById('headerProfileName');  const guestGateCard = document.getElementById('guestGateCard'); const userDashboard = document.getElementById('userDashboard'); const bottomNavBar = document.getElementById('bottomNavBar');  const homePhotoTokenVal = document.getElementById('homePhotoTokenVal'); const homeVideoTokenVal = document.getElementById('homeVideoTokenVal'); const claimDailyBtn = document.getElementById('claimDailyBtn'); const claimFeedbackMsg = document.getElementById('claimFeedbackMsg');  const menuPotret = document.getElementById('menuPotret'); const menuHdPhoto = document.getElementById('menuHdPhoto'); const menuHdVideo = document.getElementById('menuHdVideo');  function isRunningStandalone() { return window.matchMedia('(display-mode: standalone)').matches \vert{}\vert{} window.navigator.standalone === true; }  function updateInstallButtonVisibility() { const standalone = isRunningStandalone(); installAppBtn.classList.toggle('hidden', standalone); if (installBannerCard) { installBannerCard.classList.toggle('hidden', standalone); } }  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstallPrompt = e; updateInstallButtonVisibility(); });  window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; installAppBtn.classList.add('hidden'); if (installBannerCard) installBannerCard.classList.add('hidden'); });  async function handleInstallTrigger() { if (deferredInstallPrompt) { deferredInstallPrompt.prompt(); const choice = await deferredInstallPrompt.userChoice; if (choice && choice.outcome === 'accepted') { installAppBtn.classList.add('hidden'); if (installBannerCard) installBannerCard.classList.add('hidden'); } deferredInstallPrompt = null; } else { const dlLink = document.createElement('a'); dlLink.href = 'UltraHD-Studio.apk'; dlLink.download = 'UltraHD-Studio.apk'; document.body.appendChild(dlLink); dlLink.click(); dlLink.remove(); } }  installAppBtn.addEventListener('click', handleInstallTrigger); if (installBannerBtn) { installBannerBtn.addEventListener('click', handleInstallTrigger); }  function applyGlobalSettings() { if (globalConfig.siteOpen === false) { maintenanceText.textContent = globalConfig.maintenanceMsg \vert{}\vert{} 'Website sedang dalam pemeliharaan oleh Owner.'; maintenanceOverlay.classList.remove('hidden'); } else { maintenanceOverlay.classList.add('hidden'); }  if (globalConfig.announcement) { announcementText.textContent = globalConfig.announcement; announcementBar.classList.remove('hidden'); } else { announcementBar.classList.add('hidden'); }  menuPotret.classList.toggle('disabled', globalConfig.enablePotret === false); menuHdPhoto.classList.toggle('disabled', globalConfig.enableHdPhoto === false); menuHdVideo.classList.toggle('disabled', globalConfig.enableHdVideo === false); }  function updateHeaderProfileBadge() { if (!activeUsername) { headerProfilePill.classList.add('hidden'); return; } const savedAvatar = localStorage.getItem(`uhd_avatar_${activeUsername}`) || '';
      if (savedAvatar) {
        headerAvatarCircle.innerHTML = `<img src="${savedAvatar}" alt="${activeUsername}" />`; } else { headerAvatarCircle.textContent = activeUsername.charAt(0).toUpperCase(); } headerProfileName.textContent = `@${activeUsername}`;
      headerProfilePill.classList.remove('hidden');
    }

    function updateTokenDashboardUI(data) {
      homePhotoTokenVal.textContent = String(data.photoTokens ?? 0);
      homeVideoTokenVal.textContent = String(data.videoTokens ?? 0);
      if (data.canClaimDaily) {
        claimDailyBtn.disabled = false;
        claimDailyBtn.textContent = 'Klaim Sekarang';
      } else {
        claimDailyBtn.disabled = true;
        claimDailyBtn.textContent = 'Sudah Diklaim';
      }
    }

    claimDailyBtn.addEventListener('click', async () => {
      if (!activeUsername) return;
      claimDailyBtn.disabled = true;
      claimDailyBtn.textContent = 'Mengklaim...';
      claimFeedbackMsg.classList.add('hidden');

      try {
        const res = await fetch('/api/limit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'claim_daily', username: activeUsername })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal klaim token harian');

        updateTokenDashboardUI(data);
        claimFeedbackMsg.style.color = '#34d399';
        claimFeedbackMsg.textContent = `Berhasil klaim +${data.addedPhoto} Token Foto & +${data
