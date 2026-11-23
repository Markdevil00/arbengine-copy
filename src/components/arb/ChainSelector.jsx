import React from 'react';
import { CHAINS } from '@/lib/chainConfig';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

const CHAIN_COLORS = {
  base: 'bg-blue-500',
  arbitrum: 'bg-sky-500',
  polygon: 'bg-purple-500'
};

export default function ChainSelector({ enabledChains, onChange }) {
  const toggle = (chain) => {
    if (enabledChains.includes(chain)) {
      if (enabledChains.length > 1) {
        onChange(enabledChains.filter(c => c !== chain));
      }
    } else {
      onChange([...enabledChains, chain]);
    }
  };

  return (
    <div className="flex gap-4">
      {Object.entries(CHAINS).map(([key, chain]) => (
        <label
          key={key}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border cursor-pointer transition-all
            ${enabledChains.includes(key) ? 'border-primary bg-primary/5 shadow-sm' : 'border-border hover:border-muted-foreground/30'}`}
        >
          <Checkbox
            checked={enabledChains.includes(key)}
            onCheckedChange={() => toggle(key)}
          />
          <div className={`w-2.5 h-2.5 rounded-full ${CHAIN_COLORS[key]}`} />
          <span className="text-sm font-medium">{chain.name}</span>
        </label>
      ))}
    </div>
  );
}