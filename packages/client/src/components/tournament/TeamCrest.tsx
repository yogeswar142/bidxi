import React from 'react';
import { IPL_TEAM_JERSEY_PALETTES } from '../../utils/countryJersey';

interface TeamCrestProps {
  teamCode: string | null | undefined;
  size?: number;
}

export const TeamCrest: React.FC<TeamCrestProps> = ({ teamCode, size = 24 }) => {
  const code = (teamCode || 'TBD').toUpperCase();
  const palette = IPL_TEAM_JERSEY_PALETTES[code] ?? {
    base: '#1e293b',
    shadow: '#0f172a',
    collar: '#0f172a',
    trim: '#64748b',
    text: '#f8fafc',
    glow: 'rgba(100,116,139,0.2)',
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M16 2 L28 7 V16 C28 23.5 22.5 28.5 16 30.5 C9.5 28.5 4 23.5 4 16 V7 Z"
        fill={palette.base}
        stroke={palette.trim}
        strokeWidth="2"
      />
      <path
        d="M16 5 L25 8.8 V15.5 C25 21 20.8 25.2 16 27 C11.2 25.2 7 21 7 15.5 V8.8 Z"
        fill="none"
        stroke="rgba(255,255,255,0.24)"
        strokeWidth="1"
      />
      <text
        x="16"
        y="19.5"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight="800"
        fontSize={code.length > 3 ? '9.5' : '10.5'}
        fill={palette.text}
      >
        {code.slice(0, 4)}
      </text>
    </svg>
  );
};
