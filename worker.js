export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api')) {
      const row = await env.DB.prepare('SELECT 1 AS ok').first();
      return Response.json({ status: 'ok', db: row });
    }
    return env.ASSETS.fetch(request);
  }
};
