import React from 'react';
import { EthernetPort, Network, Wifi } from 'lucide-react';
import type { MixerLinkType } from '@aura18/shared';

/** Icon of the PC -> XR18 link: Ethernet cable, Wi-Fi, or generic network when unknown */
export const MixerLinkIcon: React.FC<{ linkType?: MixerLinkType; className?: string }> = ({
  linkType,
  className = 'w-3.5 h-3.5',
}) => {
  if (linkType === 'ethernet') return <EthernetPort className={className} />;
  if (linkType === 'wifi') return <Wifi className={className} />;
  return <Network className={className} />;
};

export const mixerLinkLabel = (linkType?: MixerLinkType, iface?: string): string => {
  const kind = linkType === 'ethernet' ? 'cavo Ethernet' : linkType === 'wifi' ? 'Wi-Fi' : 'rete';
  return iface ? `${kind} (${iface})` : kind;
};
