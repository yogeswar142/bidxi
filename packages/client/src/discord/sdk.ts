import { DiscordSDK, DiscordSDKMock } from '@discord/embedded-app-sdk';
import { AuthUserProfile, UserAccountType } from '@ipl-mock-auction/shared';
import { setDiscordSessionToken } from '../auth/authClient';

const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID || '1559598149952217168';

// Query parameters passed into the iframe by Discord
const queryParams = new URLSearchParams(window.location.search);
const isEmbedded = queryParams.get('frame_id') != null;

let discordSdkInstance: DiscordSDK | DiscordSDKMock;

if (isEmbedded) {
  discordSdkInstance = new DiscordSDK(clientId);
} else {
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
  accountType?: UserAccountType;
  handle?: string | null;
  guestExpiresAt?: string | null;
}

let authPromise: Promise<{ auth: any; user: AuthenticatedUser; sessionToken: string }> | null = null;

/**
 * Inside Discord Activity iframe ONLY: exchanges one-time Discord OAuth code on the backend,
 * receives server-verified Discord profile from `/users/@me` and signed JWT `sessionToken`,
 * and finishes Discord SDK `authenticate`.
 */
export async function setupDiscordSdk(): Promise<{
  auth: any;
  user: AuthenticatedUser;
  sessionToken: string;
}> {
  if (!isEmbedded) {
    throw new Error('setupDiscordSdk should only run inside an embedded Discord Activity iframe.');
  }

  if (authPromise) {
    return authPromise;
  }

  authPromise = (async () => {
    try {
      await discordSdk.ready();

      const { code } = await discordSdk.commands.authorize({
        client_id: clientId,
        response_type: 'code',
        state: '',
        prompt: 'none',
        scope: ['identify', 'guilds', 'applications.commands'],
      });

      const response = await fetch('/api/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code }),
      });

      if (!response.ok) {
        throw new Error(`Discord authentication failed (status ${response.status})`);
      }

      const payload = (await response.json()) as {
        access_token: string;
        sessionToken: string;
        expiresAt: number;
        user: AuthUserProfile;
      };

      const auth = await discordSdk.commands.authenticate({ access_token: payload.access_token });
      if (!auth) {
        throw new Error('Discord SDK authenticate command returned null');
      }

      setDiscordSessionToken(payload.sessionToken, payload.expiresAt);

      // Authoritative identity comes strictly from the server-verified `/users/@me` profile
      const verifiedUser: AuthenticatedUser = {
        id: payload.user.userId,
        username: payload.user.username || payload.user.displayName,
        discriminator: '0000',
        avatar: payload.user.avatarUrl || null,
        global_name: payload.user.displayName,
        accountType: 'discord',
        handle: payload.user.username,
      };

      return {
        auth,
        user: verifiedUser,
        sessionToken: payload.sessionToken,
      };
    } catch (e) {
      authPromise = null;
      throw e;
    }
  })();

  return authPromise;
}
