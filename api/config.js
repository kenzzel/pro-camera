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

  if (req.method === 'GET') {
    const data = await redisCmd(['GET', 'uhd_global_config']);
    const parsed = data.result ? JSON.parse(data.result) : {
      apiKey: 'ht-sUTeg9S_d-OFnrWOBpthlv4TsrpIXAON9p2Sx_olfno',
      model: 'blenger/deepseek-v4.1-flash',
      mainPin: 'kenzz2026'
    };
    return res.status(200).json(parsed);
  }

  if (req.method === 'POST') {
    const { apiKey, model, mainPin } = req.body || {};
    const payload = JSON.stringify({ apiKey, model, mainPin });
    await redisCmd(['SET', 'uhd_global_config', payload]);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
