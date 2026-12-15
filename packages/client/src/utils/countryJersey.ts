export interface CountryJerseyPalette {
  base: string;
  shadow: string;
  collar: string;
  trim: string;
  text: string;
  glow: string;
}

export const COUNTRY_JERSEY_PALETTES: Record<string, CountryJerseyPalette> = {
  IND: {
    base: '#1d5fd6',
    shadow: '#13429c',
    collar: '#13429c',
    trim: '#ff7a1a',
    text: '#fde4b4',
    glow: 'rgba(29, 95, 214, 0.34)',
  },
  AUS: {
    base: '#f4c300',
    shadow: '#c79a00',
    collar: '#0f5c36',
    trim: '#0f5c36',
    text: '#0f5c36',
    glow: 'rgba(244, 195, 0, 0.28)',
  },
  ENG: {
    base: '#1b3b7a',
    shadow: '#10254f',
    collar: '#10254f',
    trim: '#d62839',
    text: '#ffffff',
    glow: 'rgba(27, 59, 122, 0.36)',
  },
  SA: {
    base: '#0e6b3a',
    shadow: '#084726',
    collar: '#084726',
    trim: '#f5c518',
    text: '#f5c518',
    glow: 'rgba(14, 107, 58, 0.34)',
  },
  NZ: {
    base: '#1c1e22',
    shadow: '#0c0d10',
    collar: '#0c0d10',
    trim: '#d8dde6',
    text: '#ffffff',
    glow: 'rgba(216, 221, 230, 0.2)',
  },
  WI: {
    base: '#6b1229',
    shadow: '#470a1a',
    collar: '#470a1a',
    trim: '#f5b82e',
    text: '#fde4b4',
    glow: 'rgba(107, 18, 41, 0.38)',
  },
  SL: {
    base: '#163a70',
    shadow: '#0d254a',
    collar: '#0d254a',
    trim: '#f5b700',
    text: '#f5b700',
    glow: 'rgba(22, 58, 112, 0.36)',
  },
  AFG: {
    base: '#1b5299',
    shadow: '#113666',
    collar: '#113666',
    trim: '#d62828',
    text: '#ffffff',
    glow: 'rgba(27, 82, 153, 0.34)',
  },
  BAN: {
    base: '#006a4e',
    shadow: '#004633',
    collar: '#004633',
    trim: '#f42a41',
    text: '#ffffff',
    glow: 'rgba(0, 106, 78, 0.34)',
  },
};

const DEFAULT_PALETTE = COUNTRY_JERSEY_PALETTES.IND;

export function getCountryJerseyPalette(countryCode: string): CountryJerseyPalette {
  return COUNTRY_JERSEY_PALETTES[countryCode.toUpperCase()] ?? DEFAULT_PALETTE;
}

/**
 * Formats a player's full name to fit cleanly across a cricket jersey chest,
 * shortening leading names to initials (or falling back to surname) like IRL kits.
 */
export function formatJerseyName(fullName: string): string {
  const clean = fullName.trim().replace(/\s+/g, ' ').toUpperCase();
  if (clean.length <= 11) {
    return clean;
  }

  const parts = clean.split(' ');
  if (parts.length === 1) {
    return clean;
  }

  const lastName = parts[parts.length - 1];
  const initials = parts.slice(0, -1).map((p) => `${p[0]}.`).join(' ');
  const abbreviated = `${initials} ${lastName}`;

  if (abbreviated.length <= 13) {
    return abbreviated;
  }

  // If even "F. LASTNAME" is long, use just the surname (standard IRL cricket jersey style)
  if (lastName.length >= 5) {
    return lastName;
  }

  return `${parts[0][0]}. ${lastName}`;
}

function getJerseyTextMetrics(label: string): {
  fontSize: number;
  textLength: number;
  letterSpacing: number;
} {
  const len = label.length;
  const textLength = Math.min(42, Math.max(18, Number((len * 3.7).toFixed(1))));

  let fontSize = 10.5;
  let letterSpacing = 0.45;

  if (len >= 13) {
    fontSize = 8.0;
    letterSpacing = 0.25;
  } else if (len >= 10) {
    fontSize = 9.2;
    letterSpacing = 0.35;
  } else if (len >= 8) {
    fontSize = 10.0;
    letterSpacing = 0.4;
  }

  return { fontSize, textLength, letterSpacing };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const IPL_TEAM_JERSEY_PALETTES: Record<string, CountryJerseyPalette> = {
  CSK: {
    base: '#facc15',
    shadow: '#ca8a04',
    collar: '#1e3a8a',
    trim: '#1d4ed8',
    text: '#1e3a8a',
    glow: 'rgba(250, 204, 21, 0.34)',
  },
  MI: {
    base: '#1d4ed8',
    shadow: '#1e3a8a',
    collar: '#0f2557',
    trim: '#f59e0b',
    text: '#fde68a',
    glow: 'rgba(37, 99, 235, 0.38)',
  },
  RCB: {
    base: '#b91c1c',
    shadow: '#450a0a',
    collar: '#111827',
    trim: '#f59e0b',
    text: '#fde68a',
    glow: 'rgba(220, 38, 38, 0.36)',
  },
  KKR: {
    base: '#5b21b6',
    shadow: '#2e1065',
    collar: '#2e1065',
    trim: '#facc15',
    text: '#fde68a',
    glow: 'rgba(124, 58, 237, 0.36)',
  },
  RR: {
    base: '#db2777',
    shadow: '#831843',
    collar: '#1e3a8a',
    trim: '#2563eb',
    text: '#ffffff',
    glow: 'rgba(236, 72, 153, 0.36)',
  },
  SRH: {
    base: '#ea580c',
    shadow: '#7c2d12',
    collar: '#111827',
    trim: '#111827',
    text: '#ffffff',
    glow: 'rgba(249, 115, 22, 0.36)',
  },
  GT: {
    base: '#0f294a',
    shadow: '#08172b',
    collar: '#08172b',
    trim: '#7dd3fc',
    text: '#e0f2fe',
    glow: 'rgba(56, 189, 248, 0.32)',
  },
  LSG: {
    base: '#0284c7',
    shadow: '#075985',
    collar: '#0c4a6e',
    trim: '#f97316',
    text: '#ffffff',
    glow: 'rgba(6, 182, 212, 0.36)',
  },
  DC: {
    base: '#2563eb',
    shadow: '#1e3a8a',
    collar: '#7f1d1d',
    trim: '#ef4444',
    text: '#ffffff',
    glow: 'rgba(37, 99, 235, 0.36)',
  },
  PK: {
    base: '#dc2626',
    shadow: '#7f1d1d',
    collar: '#7f1d1d',
    trim: '#e2e8f0',
    text: '#ffffff',
    glow: 'rgba(220, 38, 38, 0.36)',
  },
};

function renderJerseySvg(playerName: string, palette: CountryJerseyPalette, showName = true): string {
  const shouldRenderText = showName && playerName.trim().length > 0;
  const label = shouldRenderText ? formatJerseyName(playerName) : '';
  const { fontSize, textLength, letterSpacing } = shouldRenderText
    ? getJerseyTextMetrics(label)
    : { fontSize: 12, textLength: 38, letterSpacing: 0.5 };

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">` +
    `<defs>` +
    `<linearGradient id="folds"><stop stop-opacity=".42"/><stop offset=".12" stop-color="white" stop-opacity=".13"/><stop offset=".22" stop-opacity=".1"/><stop offset=".48" stop-color="white" stop-opacity=".08"/><stop offset=".72" stop-opacity=".09"/><stop offset=".86" stop-color="white" stop-opacity=".1"/><stop offset="1" stop-opacity=".48"/></linearGradient>` +
    `<linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="white" stop-opacity=".16"/><stop offset=".45" stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="black" stop-opacity=".22"/></linearGradient>` +
    `<pattern id="mesh" width="1.6" height="1.8" patternUnits="userSpaceOnUse"><path d="M0 0h.6M.8 .9h.6" stroke-opacity=".16" stroke="black" stroke-width=".5"/></pattern>` +
    `<path id="body" d="M39 12Q29 14 24 18L25 43Q28 57 24 87Q50 91 76 87Q72 57 75 43L76 18L61 12Z"/>` +
    `<g id="side"><path d="M36 13L23 18Q19 20 6 39L21 49L26 42Q25 24 36 13" fill="${palette.base}"/><path d="M36 13L23 18Q19 20 6 39L21 49L26 42Q25 24 36 13" fill="url(#folds)"/><path d="M7 37L22 47M22 20L34 15" stroke="${palette.trim}" stroke-width="2.5"/><path d="M18 29L26 42L32 52L26 48L26 69L29 84L24 87L25 41Z" fill="${palette.shadow}" opacity=".68"/><path d="M9 35L23 44" fill="none" stroke="white" stroke-opacity=".35" stroke-width=".5"/></g>` +
    `</defs>` +
    `<use xlink:href="#body" fill="${palette.base}"/>` +
    `<use xlink:href="#body" fill="url(#folds)"/>` +
    `<use xlink:href="#body" fill="url(#sheen)"/>` +
    `<use xlink:href="#side"/>` +
    `<use xlink:href="#side" transform="translate(100 0) scale(-1 1)"/>` +
    `<path d="M25 85Q50 89 75 85" stroke="black" opacity=".32" stroke-width=".6" stroke-dasharray="1 .5" fill="none"/>` +
    `<path d="M27 56Q50 58 73 56" stroke="${palette.trim}" stroke-opacity=".22" stroke-width=".6" fill="none"/>` +
    `<use xlink:href="#body" fill="url(#mesh)"/>` +
    `<path d="M38 12Q50 8 62 12Q50 27 38 12" fill="${palette.collar}"/>` +
    `<path d="M38 12Q50 27 62 12" fill="none" stroke="${palette.trim}" stroke-width="3"/>` +
    `<path d="M50 21v7" stroke="${palette.trim}" stroke-width="1.4" stroke-linecap="round" opacity=".85"/>` +
    (shouldRenderText
      ? `<text x="50" y="45" text-anchor="middle" font-family="Impact, Haettenschweiler, 'Arial Black', sans-serif" font-weight="normal" font-size="${fontSize}" letter-spacing="${letterSpacing}" textLength="${textLength}" lengthAdjust="spacingAndGlyphs" fill="${palette.text}" stroke="#000" stroke-opacity=".28" stroke-width=".48" paint-order="stroke">${escapeXml(label)}</text>`
      : '') +
    `</svg>`
  );
}

export function getCountryJerseySvg(playerName: string, countryCode: string): string {
  return renderJerseySvg(playerName, getCountryJerseyPalette(countryCode));
}

export function getCountryJerseyDataUri(playerName: string, countryCode: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(getCountryJerseySvg(playerName, countryCode))}`;
}

export function getTeamJerseyDataUri(playerName: string, teamCode: string, showName = false): string {
  const palette = IPL_TEAM_JERSEY_PALETTES[teamCode.toUpperCase()] ?? DEFAULT_PALETTE;
  return `data:image/svg+xml;utf8,${encodeURIComponent(renderJerseySvg(playerName, palette, showName))}`;
}
