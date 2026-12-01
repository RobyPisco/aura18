import React from 'react';
import type { ChannelIconId } from '@aura18/shared';

import { tr } from '@aura18/shared';
export const CHANNEL_ICONS: Array<{ id: ChannelIconId; label: string }> = [
  { id: 'kick', label: tr("Kick") },
  { id: 'snare', label: tr("Snare") },
  { id: 'toms', label: tr("Toms") },
  { id: 'floortom', label: tr("Timpano") },
  { id: 'hihat', label: tr("Hi-Hat") },
  { id: 'cymbals', label: tr("Mic Piatti") },
  { id: 'ohl', label: tr("OH Left") },
  { id: 'ohr', label: tr("OH Right") },
  { id: 'drums', label: tr("Batteria") },
  { id: 'perc', label: tr("Percuss.") },
  { id: 'bass', label: tr("Basso") },
  { id: 'egtr', label: tr("Chit. Elettr.") },
  { id: 'agtr', label: tr("Chit. Acust.") },
  { id: 'keys', label: tr("Tastiere") },
  { id: 'synth', label: tr("Synth / Pad") },
  { id: 'organ', label: tr("Organo") },
  { id: 'vox', label: tr("Voce Lead") },
  { id: 'bvox', label: tr("Cori") },
  { id: 'wireless', label: tr("Radiomic") },
  { id: 'di', label: tr("DI / Line") },
  { id: 'click', label: tr("Click") },
  { id: 'playback', label: tr("Basi / Aux") },
  { id: 'dj', label: tr("DJ / Loop") },
  { id: 'usb', label: 'USB / PC' },
  { id: 'fx', label: tr("Effetti FX") },
  { id: 'monitor', label: tr("Monitor") },
  { id: 'speaker', label: tr("Main PA") },
  { id: 'sub', label: tr("Subwoofer") },
  { id: 'rta', label: tr("Mic RTA") },
  { id: 'band', label: tr("Band / Mix") },
  { id: 'dca', label: tr("DCA Group") },
  { id: 'none', label: tr("Nessuna") },
];

interface ChannelIconProps {
  icon?: ChannelIconId;
  className?: string;
}

/** Crisp custom pro-audio instrument icons inspired by Mixing Station */
export const ChannelIcon: React.FC<ChannelIconProps> = ({ icon = 'none', className = 'w-4 h-4' }) => {
  if (icon === 'none') return null;

  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
  };

  switch (icon) {
    case 'kick':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="14.5" cy="14" r="2.2" />
          <path d="M5.5 18.5L3.5 21M18.5 18.5L20.5 21" />
        </svg>
      );
    case 'snare':
      return (
        <svg {...common}>
          <ellipse cx="12" cy="8.5" rx="8" ry="3" />
          <path d="M4 8.5v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
          <path d="M8 11.5v5.5M16 11.5v5.5M5 4l6 4M19 4l-6 4" />
        </svg>
      );
    case 'hihat':
      return (
        <svg {...common}>
          <path d="M4 9.5Q12 6.5 20 9.5M4 11.5Q12 14.5 20 11.5" />
          <path d="M12 4v17M8.5 21h7" />
        </svg>
      );
    case 'drums':
      return (
        <svg {...common}>
          <circle cx="12" cy="15" r="5" />
          <ellipse cx="6.5" cy="7.5" rx="4" ry="1.6" />
          <ellipse cx="17.5" cy="7.5" rx="4" ry="1.6" />
          <path d="M6.5 9.1V17M17.5 9.1V17" />
        </svg>
      );
    case 'bass':
      return (
        <svg {...common}>
          <path d="M19 3l2 2-7.5 7.5" />
          <path d="M11.5 10.5c-2.8-1-6 .6-6.8 3.2-.8 2.6.8 5.4 3.4 6.2 2.6.8 5.4-.5 6.1-3 .5-1.7.1-3.3-1-4.5" />
          <circle cx="9.2" cy="15.2" r="1.2" fill="currentColor" />
        </svg>
      );
    case 'egtr':
      return (
        <svg {...common}>
          <path d="M18.5 3.5l2 2-7 7" />
          <path d="M12 11l-4-1.5L4.5 14l2 2-2 3.5 4.5 1 4.5-4.5-1.5-5z" />
          <path d="M8 15.5l2.5 2.5" />
        </svg>
      );
    case 'agtr':
      return (
        <svg {...common}>
          <path d="M19 3l2 2-6.5 6.5" />
          <circle cx="8.5" cy="15.5" r="4.8" />
          <circle cx="12.5" cy="11.5" r="2.8" />
          <circle cx="9.5" cy="14.5" r="1.3" fill="currentColor" />
        </svg>
      );
    case 'keys':
      return (
        <svg {...common}>
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <path d="M7.5 6v12M12 6v12M16.5 6v12" />
          <path d="M6 6v6.5h2.5V6M10.8 6v6.5h2.5V6M15.5 6v6.5H18V6" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'vox':
      return (
        <svg {...common}>
          <rect x="9" y="3" width="6" height="10" rx="3" />
          <path d="M6 10a6 6 0 0 0 12 0M12 16v5M8.5 21h7" />
        </svg>
      );
    case 'bvox':
      return (
        <svg {...common}>
          <rect x="5" y="4" width="4.5" height="8" rx="2.2" />
          <rect x="14.5" y="4" width="4.5" height="8" rx="2.2" />
          <path d="M7.25 12v8M16.75 12v8M4.5 20h5.5M14 20h5.5" />
        </svg>
      );
    case 'click':
      return (
        <svg {...common}>
          <path d="M6 20L10.5 4h3L18 20H6z" />
          <path d="M12 16l5-9" />
          <circle cx="15" cy="10.5" r="1.4" fill="currentColor" />
        </svg>
      );
    case 'playback':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <polygon points="10,8.5 16,12 10,15.5" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'fx':
      return (
        <svg {...common}>
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" />
          <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
        </svg>
      );
    case 'monitor':
      return (
        <svg {...common}>
          <path d="M4 13a8 8 0 0 1 16 0" />
          <rect x="3" y="13" width="3.5" height="6.5" rx="1.5" />
          <rect x="17.5" y="13" width="3.5" height="6.5" rx="1.5" />
        </svg>
      );
    case 'speaker':
      return (
        <svg {...common}>
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <circle cx="12" cy="8" r="1.6" />
          <circle cx="12" cy="15" r="3.4" />
        </svg>
      );
    case 'dca':
      return (
        <svg {...common}>
          <path d="M6 4v16M12 4v16M18 4v16" />
          <rect x="4" y="8" width="4" height="3" rx="0.8" fill="currentColor" />
          <rect x="10" y="13" width="4" height="3" rx="0.8" fill="currentColor" />
          <rect x="16" y="6" width="4" height="3" rx="0.8" fill="currentColor" />
        </svg>
      );
    case 'toms':
      return (
        <svg {...common}>
          <ellipse cx="7.5" cy="8.5" rx="4.5" ry="1.8" />
          <path d="M3 8.5v5c0 1 2 1.8 4.5 1.8s4.5-.8 4.5-1.8v-5" />
          <ellipse cx="16.5" cy="10.5" rx="4.5" ry="1.8" />
          <path d="M12 10.5v5.5c0 1 2 1.8 4.5 1.8s4.5-.8 4.5-1.8v-5.5" />
          <path d="M12 15v5M9 20h6" />
        </svg>
      );
    case 'floortom':
      return (
        <svg {...common}>
          <ellipse cx="12" cy="6.5" rx="6.5" ry="2.2" />
          <path d="M5.5 6.5v9c0 1.2 2.9 2.2 6.5 2.2s6.5-1 6.5-2.2v-9" />
          <path d="M5.5 13l-2 8M18.5 13l2 8M12 17.7V21" />
        </svg>
      );
    case 'cymbals':
      return (
        <svg {...common}>
          <path d="M9.5 3.5l5 3" strokeWidth="2.2" />
          <path d="M14.5 6.5L19 3.5" strokeWidth="1.4" />
          <path d="M3 13Q12 8.8 21 13" />
          <ellipse cx="12" cy="11.8" rx="2.2" ry="1" />
          <path d="M12 10.5V21M9 21l3-4 3 4" />
        </svg>
      );
    case 'ohl':
      return (
        <svg {...common}>
          <path d="M4 5l5.5 3.5" strokeWidth="2.2" />
          <path d="M3 14.5Q10.5 11 18 14.5" />
          <path d="M10.5 13v8M8 21l2.5-3.5L13 21" />
          <path d="M16.5 4.5v6h3.8" strokeWidth="2" />
        </svg>
      );
    case 'ohr':
      return (
        <svg {...common}>
          <path d="M20 5l-5.5 3.5" strokeWidth="2.2" />
          <path d="M6 14.5Q13.5 11 21 14.5" />
          <path d="M13.5 13v8M11 21l2.5-3.5L16 21" />
          <path d="M4.2 10.5v-6h2.4a1.6 1.6 0 0 1 0 3.2H4.2m2.2 0L8 10.5" strokeWidth="1.9" />
        </svg>
      );
    case 'perc':
      return (
        <svg {...common}>
          <ellipse cx="8" cy="6.5" rx="3.8" ry="1.6" />
          <path d="M4.2 6.5l1.2 12c.2 1 1.3 1.5 2.6 1.5s2.4-.5 2.6-1.5l1.2-12" />
          <ellipse cx="16.5" cy="8.5" rx="3.4" ry="1.4" />
          <path d="M13.1 8.5l1 10c.2.9 1.1 1.5 2.4 1.5s2.2-.6 2.4-1.5l1-10" />
        </svg>
      );
    case 'synth':
      return (
        <svg {...common}>
          <rect x="2.5" y="5" width="19" height="14" rx="2" />
          <path d="M5.5 13l2-4.5 2.5 5.5 2.5-6 2 5 2-2.5h2" />
          <circle cx="6.5" cy="8" r="0.8" fill="currentColor" />
          <circle cx="17.5" cy="8" r="0.8" fill="currentColor" />
        </svg>
      );
    case 'organ':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 10h18M7 4v6M11 4v6M15 4v6M6 10v10M10 10v10M14 10v10M18 10v10" />
          <circle cx="7" cy="7.5" r="0.9" fill="currentColor" />
          <circle cx="11" cy="6.5" r="0.9" fill="currentColor" />
          <circle cx="15" cy="8" r="0.9" fill="currentColor" />
        </svg>
      );
    case 'wireless':
      return (
        <svg {...common}>
          <circle cx="12" cy="7.5" r="3.2" />
          <path d="M10.2 10.5l.8 9.5h2l.8-9.5" />
          <path d="M6.5 4.5a7 7 0 0 0 0 6M17.5 4.5a7 7 0 0 1 0 6" />
          <path d="M4 2.8a10 10 0 0 0 0 9.4M20 2.8a10 10 0 0 1 0 9.4" />
        </svg>
      );
    case 'di':
      return (
        <svg {...common}>
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <circle cx="8" cy="12" r="2.2" />
          <circle cx="16" cy="12" r="1.4" />
          <path d="M12 9v6" />
        </svg>
      );
    case 'dj':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="10.5" cy="12" r="5" />
          <circle cx="10.5" cy="12" r="1.3" fill="currentColor" />
          <path d="M18 7v6l-2.5 2.5" />
        </svg>
      );
    case 'usb':
      return (
        <svg {...common}>
          <path d="M12 3v15" />
          <path d="M9.5 5.5L12 3l2.5 2.5" />
          <path d="M12 14l-4.5-2.5V9M12 12l4.5-2.5V8" />
          <circle cx="7.5" cy="8.5" r="1.2" fill="currentColor" />
          <rect x="15.3" y="6.8" width="2.4" height="2.4" fill="currentColor" stroke="none" />
          <circle cx="12" cy="19.2" r="1.6" fill="currentColor" />
        </svg>
      );
    case 'sub':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="12" cy="11" r="4.8" />
          <circle cx="12" cy="11" r="1.6" fill="currentColor" />
          <path d="M7 17.5h10" />
        </svg>
      );
    case 'rta':
      return (
        <svg {...common}>
          <path d="M12 3v18M10 3h4M9.5 14h5M10.5 14v7h3v-7" />
          <path d="M5 7l2-1.5M5 10l2-1M19 7l-2-1.5M19 10l-2-1" />
        </svg>
      );
    case 'band':
      return (
        <svg {...common}>
          <path d="M9 17.5V6.5l10-2v11" />
          <circle cx="6.5" cy="17.5" r="2.5" />
          <circle cx="16.5" cy="15.5" r="2.5" />
        </svg>
      );
    default:
      return null;
  }
};
