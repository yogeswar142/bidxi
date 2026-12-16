import React from 'react';

export interface IconProps {
  size?: number;
  className?: string;
  title?: string;
}

const baseSvgProps = (size: number, className?: string) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.85,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className,
  'aria-hidden': true as const,
});

export const IconGavel: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M14 5l5 5" />
    <path d="M9.5 3.5l5 5-4 4-5-5z" />
    <path d="M12.5 10.5L4.5 18.5a1.4 1.4 0 0 0 2 2l8-8" />
    <path d="M14 20h7" />
  </svg>
);

export const IconVolumeOn: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M11 5L6 9H3v6h3l5 4V5z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M18.5 6a8.5 8.5 0 0 1 0 12" />
  </svg>
);

export const IconVolumeMute: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M11 5L6 9H3v6h3l5 4V5z" />
    <path d="M22 9l-6 6" />
    <path d="M16 9l6 6" />
  </svg>
);

export const IconSettings: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c0 .65.39 1.24 1 1.51H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export const IconExit: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="M16 17l5-5-5-5" />
    <path d="M21 12H9" />
  </svg>
);

export const IconShield: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="M9.5 12l2 2 3.5-4" />
  </svg>
);

export const IconHistory: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
    <path d="M12 7v5l3 2" />
  </svg>
);

export const IconClock: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 3" />
  </svg>
);

export const IconPlane: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
  </svg>
);

export const IconHomePin: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z" />
    <circle cx="12" cy="11" r="2" />
  </svg>
);

export const IconPrev: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M15 18l-6-6 6-6" />
  </svg>
);

export const IconNext: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M9 18l6-6-6-6" />
  </svg>
);

export const IconNextSet: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M5 4l8 8-8 8V4z" />
    <path d="M13 4l8 8-8 8V4z" />
  </svg>
);

export const IconPause: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <rect x="6" y="4" width="4" height="16" rx="1" />
    <rect x="14" y="4" width="4" height="16" rx="1" />
  </svg>
);

export const IconPlay: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <polygon points="6 4 20 12 6 20 6 4" />
  </svg>
);

export const IconReset: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M21 12a9 9 0 0 0-15.5-6.3L3 8" />
    <path d="M3 3v5h5" />
    <path d="M3 12a9 9 0 0 0 15.5 6.3L21 16" />
    <path d="M16 16h5v5" />
  </svg>
);

export const IconSkip: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <polygon points="5 4 15 12 5 20 5 4" />
    <line x1="19" y1="5" x2="19" y2="19" />
  </svg>
);

export const IconCrown: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M3 18h18v2H3z" />
    <path d="M4 15L2 7l5 4 5-6 5 6 5-4-2 8H4z" />
  </svg>
);

export const IconCheck: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

export const IconClose: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

export const IconAlert: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

export const IconTrophy: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
    <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
    <path d="M4 22h16" />
    <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
    <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
    <path d="M18 2H6v7a6 6 0 0 0 12 0V2z" />
  </svg>
);

export const IconMail: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <polyline points="22,6 12,13 2,6" />
  </svg>
);

export const IconVote: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M9 12l2 2 4-4" />
    <path d="M5 7c0-1.1.9-2 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7z" />
  </svg>
);

export const IconStop: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <rect x="5" y="5" width="14" height="14" rx="2" />
  </svg>
);

export const IconHome: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M3 10l9-7 9 7v11a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1V10z" />
  </svg>
);

export const IconStar: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2" />
  </svg>
);

export const IconBolt: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
  </svg>
);

export const IconFlame: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M12 2c.5 3.5-2 5-2 8a4 4 0 0 0 8 0c0-2.5-1.5-4.5-3-6 .5 2-1 3.5-1 3.5S13.5 4.5 12 2z" />
    <path d="M8.5 10.5C6.5 12 6 14 6 15.5a6 6 0 0 0 12 0" />
  </svg>
);

export const IconSpin: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M12 2a10 10 0 0 1 8.66 5" />
    <path d="M22 12a10 10 0 0 1-5 8.66" />
    <path d="M12 22a10 10 0 0 1-8.66-5" />
    <path d="M2 12a10 10 0 0 1 5-8.66" />
    <circle cx="12" cy="12" r="2.5" />
  </svg>
);

export const IconBat: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M18 3l3 3-9 9-3-3 9-9z" />
    <path d="M9 12l-5 5" />
    <path d="M3 19l2 2" />
  </svg>
);

export const IconGloves: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M7 11V7a2 2 0 0 1 4 0v4" />
    <path d="M11 10V5a2 2 0 0 1 4 0v6" />
    <path d="M15 11V8a2 2 0 0 1 4 0v6a7 7 0 0 1-14 0v-2a2 2 0 0 1 2-2h0z" />
  </svg>
);

export const IconBalance: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <line x1="12" y1="3" x2="12" y2="21" />
    <path d="M4 7h16" />
    <path d="M6 7l-3 7h6l-3-7z" />
    <path d="M18 7l-3 7h6l-3-7z" />
  </svg>
);

export const IconArrowRight: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M5 12h14" />
    <path d="M13 6l6 6-6 6" />
  </svg>
);

export const IconTarget: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.5" />
  </svg>
);

export const IconScroll: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M19 4H8a2 2 0 0 0-2 2v12a2 2 0 0 1-2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z" />
    <path d="M10 9h5" />
    <path d="M10 13h5" />
  </svg>
);

export const IconUsers: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <circle cx="9" cy="7" r="3" />
    <path d="M3 20v-1a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v1" />
    <circle cx="17" cy="8" r="2.5" />
    <path d="M17 15h1a3 3 0 0 1 3 3v2" />
  </svg>
);

export const IconStadium: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <ellipse cx="12" cy="8" rx="9" ry="3.5" />
    <path d="M3 8v8c0 1.93 4.03 3.5 9 3.5s9-1.57 9-3.5V8" />
    <path d="M7 11.5v7.2" />
    <path d="M17 11.5v7.2" />
    <path d="M12 12v7.5" />
  </svg>
);

export const IconCoins: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <ellipse cx="10" cy="7" rx="6" ry="2.5" />
    <path d="M4 7v5c0 1.38 2.69 2.5 6 2.5s6-1.12 6-2.5V7" />
    <path d="M4 12v5c0 1.38 2.69 2.5 6 2.5s6-1.12 6-2.5v-5" />
  </svg>
);

export const IconCopy: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const IconInfo: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <line x1="12" y1="16" x2="12" y2="11" />
    <line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
);

export const IconChevronUp: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M18 15l-6-6-6 6" />
  </svg>
);

export const IconChevronDown: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const IconLock: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

export const IconList: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseSvgProps(size, className)}>
    <line x1="4" y1="6" x2="20" y2="6" />
    <line x1="4" y1="12" x2="20" y2="12" />
    <line x1="4" y1="18" x2="20" y2="18" />
  </svg>
);
