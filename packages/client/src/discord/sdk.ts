import { DiscordSDK, DiscordSDKMock } from '@discord/embedded-app-sdk';

const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID || '1559598149952217168';

// Query parameters passed into the iframe by Discord
const queryParams = new URLSearchParams(window.location.search);
const isEmbedded = queryParams.get('frame_id') != null;

let discordSdkInstance: DiscordSDK | DiscordSDKMock;

if (isEmbedded) {
  discordSdkInstance = new DiscordSDK(clientId);
} else {
  // Graceful browser fallback for local UI development outside Discord iframe
  console.warn('Running outside Discord iframe - using mock SDK for local layout preview');
  discordSdkInstance = new DiscordSDKMock(clientId, null, null, null);
}

export const discordSdk = discordSdkInstance;
export const isRunningInDiscord = isEmbedded;

export interface AuthenticatedUser {
  id: string;
  username: string;
  discriminator: string;
  avatar?: string | null;
  global_name?: string | null;
}

let authPromise: Promise<{ auth: any; user: AuthenticatedUser }> | null = null;

export async function setupDiscordSdk(): Promise<{ auth: any; user: AuthenticatedUser }> {
  if (authPromise) {
    return authPromise;
  }

  authPromise = (async () => {
    try {
      await discordSdk.ready();

      if (!isEmbedded) {
        const isLocal =
          window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
        if (isLocal) {
          return {
            auth: { access_token: 'mock_token' },
            user: {
              id: 'mock-user-123',
              username: 'LocalDevPlayer',
              discriminator: '0000',
              avatar: null,
              global_name: 'Local Dev Player',
            },
          };
        }

        // On deployed standalone website (outside Discord iframe), assign a persistent per-browser guest identity
        // so multiple players visiting the website do not collide on a shared userId.
        const storageKey = 'bidxi_web_guest_user';
        let guestUser: AuthenticatedUser | null = null;
        try {
          const cached = localStorage.getItem(storageKey);
          if (cached) guestUser = JSON.parse(cached) as AuthenticatedUser;
        } catch {
          // Ignore storage errors in restricted contexts
        }

        if (!guestUser || !guestUser.id) {
          const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
          guestUser = {
            id: `web-${Date.now().toString(36)}-${suffix}`,
            username: `Manager_${suffix}`,
            discriminator: '0000',
            avatar: null,
            global_name: `Manager ${suffix}`,
          };
          try {
            localStorage.setItem(storageKey, JSON.stringify(guestUser));
          } catch {
            // Ignore storage errors
          }
        }

        return {
          auth: { access_token: 'web_guest_token' },
          user: guestUser,
        };
      }

      // 1. Authorize with Discord client to retrieve one-time code
      const { code } = await discordSdk.commands.authorize({
        client_id: clientId,
        response_type: 'code',
        state: '',
        prompt: 'none',
        scope: ['identify', 'guilds', 'applications.commands'],
      });

      // 2. Exchange code with our authoritative Cloudflare Worker backend
      const response = await fetch('/api/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code }),
      });

      if (!response.ok) {
        throw new Error(`Token exchange failed with status ${response.status}`);
      }

      const { access_token } = await response.json();

      // 3. Authenticate with Discord client using the backend-provided access_token
      const auth = await discordSdk.commands.authenticate({ access_token });
      if (!auth) {
        throw new Error('Discord SDK authenticate command returned null');
      }

      return {
        auth,
        user: auth.user,
      };
    } catch (e) {
      authPromise = null; // Clear so subsequent attempts or reloads can retry cleanly
      throw e;
    }
  })();

  return authPromise;
}
