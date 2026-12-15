import { RoomState } from '@ipl-mock-auction/shared';

interface FranchiseMeta {
  name: string;
  color: number;
}

const FRANCHISE_META: Record<string, FranchiseMeta> = {
  CSK: { name: 'Chennai Super Kings', color: 0xFBBF24 },
  MI: { name: 'Mumbai Indians', color: 0x2563EB },
  RCB: { name: 'Royal Challengers Bengaluru', color: 0xDC2626 },
  KKR: { name: 'Kolkata Knight Riders', color: 0x7C3AED },
  RR: { name: 'Rajasthan Royals', color: 0xEC4899 },
  SRH: { name: 'Sunrisers Hyderabad', color: 0xF97316 },
  GT: { name: 'Gujarat Titans', color: 0x1E3A8A },
  LSG: { name: 'Lucknow Super Giants', color: 0x06B6D4 },
  DC: { name: 'Delhi Capitals', color: 0x1D4ED8 },
  PK: { name: 'Punjab Kings', color: 0xB91C1C },
};

/**
 * Extracts a raw 17-20 digit Discord snowflake from a participant userId (e.g. `dsc_12345...` or `12345...`).
 * Returns null for web browser guest/account users (`gst_*`, `usr_*`) who have no Discord connection.
 */
export function extractDiscordSnowflakeId(userId: string): string | null {
  if (typeof userId !== 'string') return null;
  const trimmed = userId.trim();
  const match = /^(?:dsc_)?(\d{17,20})$/.exec(trimmed);
  return match ? match[1] : null;
}

export async function sendAuctionSummaryDMs(roomState: RoomState): Promise<void> {
  const botToken = process.env.DISCORD_BOT_TOKEN;
  if (!botToken) {
    console.warn('[DISCORD DM] DISCORD_BOT_TOKEN is not configured in .env. Skipping DM dispatch.');
    return;
  }

  const participants = Object.values(roomState.participants || {});
  const discordParticipants = participants
    .map((participant) => ({
      participant,
      discordRecipientId: extractDiscordSnowflakeId(participant.userId),
    }))
    .filter((item): item is { participant: (typeof participants)[number]; discordRecipientId: string } =>
      Boolean(item.discordRecipientId)
    );

  if (discordParticipants.length === 0) {
    console.log(`[DISCORD DM] No connected Discord accounts in room ${roomState.roomCode}; skipping Discord DMs.`);
    return;
  }

  console.log(`[DISCORD DM] Dispatching final squad DMs to ${discordParticipants.length} Discord participant(s)...`);

  const targetSquadSize = roomState.config?.maxSquadSize ?? roomState.config?.minSquadSize ?? 18;
  const overseasCap = roomState.config?.maxOverseas ?? 8;

  for (const { participant, discordRecipientId } of discordParticipants) {
    try {
      const teamCode = participant.teamCode;
      const teamMeta = teamCode ? FRANCHISE_META[teamCode] || { name: teamCode, color: 0xD4AF37 } : null;
      const roster = teamCode ? roomState.teamRosters[teamCode] : null;

      const signedPlayers = roster?.players || [];
      const spentLakhs = signedPlayers.reduce((sum, p) => sum + p.priceLakhs, 0);
      const spentCr = (spentLakhs / 100).toFixed(2);
      const remainingCr = roster ? (roster.purseRemainingLakhs / 100).toFixed(2) : '100.00';
      const overseasCount = signedPlayers.filter(
        (p) => p.player.country !== 'India' && p.player.country !== 'IND'
      ).length;

      let playerListText = 'No players acquired during this auction.';
      if (signedPlayers.length > 0) {
        playerListText = signedPlayers
          .map(
            (sp, idx) =>
              `\`#${idx + 1}\` **${sp.player.name}** (${sp.player.role}) — **₹${(sp.priceLakhs / 100).toFixed(2)} Cr**`
          )
          .join('\n');
      }

      // Truncate to safe Discord embed field limit (1024 chars)
      if (playerListText.length > 1020) {
        playerListText = playerListText.slice(0, 1000) + '\n...and more';
      }

      const embed = {
        title: `🏏 BID XI — Final Squad: ${teamMeta ? teamMeta.name : 'Auction Participant'}`,
        description: `**Room Code:** \`${roomState.roomCode}\`\n**Manager:** <@${discordRecipientId}>\n\nHere is your official squad summary from your IPL Mock Auction room!`,
        color: teamMeta ? teamMeta.color : 0xD4AF37,
        fields: [
          {
            name: '💰 Purse Summary',
            value: `• Spent: **₹${spentCr} Cr**\n• Left: **₹${remainingCr} Cr**`,
            inline: true,
          },
          {
            name: '📋 Squad Count',
            value: `• Signed: **${signedPlayers.length} / ${targetSquadSize}**\n• Overseas: **${overseasCount} / ${overseasCap}**`,
            inline: true,
          },
          {
            name: `👥 Signed Players (${signedPlayers.length})`,
            value: playerListText,
            inline: false,
          },
        ],
        footer: {
          text: 'BidXI • IPL Mock Auction Discord Activity',
        },
        timestamp: new Date().toISOString(),
      };

      // 1. Open DM channel with the participant
      const dmChannelRes = await fetch('https://discord.com/api/v10/users/@me/channels', {
        method: 'POST',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ recipient_id: discordRecipientId }),
      });

      if (!dmChannelRes.ok) {
        const errData = await dmChannelRes.json();
        console.warn(`[DISCORD DM] Could not open DM channel with user ${participant.username} (${participant.userId}):`, errData);
        continue;
      }

      const dmChannel = (await dmChannelRes.json()) as { id: string };

      // 2. Send the squad summary embed to the DM channel
      const sendRes = await fetch(`https://discord.com/api/v10/channels/${dmChannel.id}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ embeds: [embed] }),
      });

      if (!sendRes.ok) {
        const sendErr = await sendRes.json();
        console.warn(`[DISCORD DM] Failed to deliver message to user ${participant.username}:`, sendErr);
      } else {
        console.log(`[DISCORD DM] Successfully sent squad report to ${participant.username} (${participant.userId})!`);
      }
    } catch (err: any) {
      console.error(`[DISCORD DM EXCEPTION] Error DMing user ${participant.userId}:`, err);
    }
  }
}
