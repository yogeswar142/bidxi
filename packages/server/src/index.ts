export interface Env {
  ENVIRONMENT: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Standard CORS headers for Discord Activity iframe
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // Health check endpoint
    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ status: 'ok', service: 'ipl-mock-auction-server' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Discord OAuth2 Token Exchange
    // Authoritative backend step - DISCORD_CLIENT_SECRET is NEVER sent to browser
    if (url.pathname === '/api/token' && request.method === 'POST') {
      try {
        const body = (await request.json()) as { code?: string };
        if (!body.code) {
          return new Response(JSON.stringify({ error: 'Missing code parameter' }), {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }

        const clientId = env.DISCORD_CLIENT_ID;
        const clientSecret = env.DISCORD_CLIENT_SECRET;

        if (!clientId || !clientSecret) {
          return new Response(
            JSON.stringify({ error: 'Server misconfiguration: DISCORD_CLIENT_ID or DISCORD_CLIENT_SECRET missing' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const discordResponse = await fetch('https://discord.com/api/oauth2/token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'authorization_code',
            code: body.code,
          }),
        });

        if (!discordResponse.ok) {
          const errText = await discordResponse.text();
          return new Response(
            JSON.stringify({ error: 'Discord OAuth token exchange failed', details: errText }),
            { status: discordResponse.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const tokenData = await discordResponse.json();
        return new Response(JSON.stringify(tokenData), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message || 'Internal server error' }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response('Not Found', { status: 404, headers: corsHeaders });
  },
};
