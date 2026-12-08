'use client';

import React, { useState } from 'react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/components/ui/popover';

const ADDRESS = 'nano_1osom16ctb773i6zi5fnepfro7bcmr5yqxb4qnmtzxkmdg88o4x6obmchzna';

export const DonationImagePopover: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const [copied, setCopied] = useState(false);
  return (
    <Popover>
      <PopoverTrigger asChild>
        {compact ? (
          <button
            aria-label="Summon a meteor with a tip"
            title="Summon a meteor with a tip"
            className="flex h-11 w-11 shrink-0 select-none flex-col items-center justify-center rounded-xl border border-white/15 bg-black/75 text-gray-200 shadow-2xl shadow-black/50 backdrop-blur-md transition-all hover:border-[#209ce9]/60 hover:text-white active:scale-95"
          >
            <span className="text-base leading-none">☄️</span>
            <span className="mt-0.5 text-[9px] font-medium uppercase leading-none tracking-[0.1em] text-[#4db8ff]">tip</span>
          </button>
        ) : (
          /* The same glass card as the dashboard above it. */
          <button className="flex w-full select-none items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/70 px-4 py-2.5 text-left text-xs text-gray-300 shadow-2xl shadow-black/40 backdrop-blur-md transition-colors hover:border-[#209ce9]/60 hover:text-white">
            <span>
              <span className="mr-1.5">☄️</span>Summon a meteor with a tip
            </span>
            <span className="text-[10px] uppercase tracking-[0.14em] text-[#4db8ff]">Ӿ tip</span>
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        side={compact ? 'top' : 'bottom'}
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className="w-[min(40rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-white/10 bg-black/90 p-0 text-gray-300 shadow-2xl backdrop-blur-md"
      >
        {/* QR beside the text on a wide screen (short enough to open below the button), above it on a phone. */}
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-stretch">
          {/* The QR code alone, large enough to scan from across a desk: the left square of the tip card. */}
          <div
            role="img"
            aria-label="QR code of the Nano tip address"
            className="mx-auto aspect-square w-[min(19rem,calc(100vw-4rem))] shrink-0 rounded-xl bg-[#2c3e50] bg-no-repeat"
            style={{ backgroundImage: 'url(/donation/my_nano_donation_account.jpg)', backgroundSize: 'auto 158%', backgroundPosition: '14.7% 47%' }}
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="text-lg font-medium text-white">Summon a meteor ☄️</div>
            <p className="mt-1.5 text-sm leading-snug text-gray-400">Scan with your Nano wallet and send any amount. A meteor comes down on the globe for it.</p>
            <div className="mt-4 text-[10px] font-medium uppercase tracking-[0.14em] text-gray-500 sm:mt-auto">Tip address</div>
            <button
              className="mt-1 w-full break-all rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-left font-mono text-[11px] leading-snug text-gray-200 transition-colors hover:border-[#209ce9]/60"
              title="Copy the address"
              onClick={() => {
                navigator.clipboard?.writeText(ADDRESS).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {ADDRESS}
              <span className="mt-1 block font-sans text-[10px] uppercase tracking-[0.14em] text-[#4db8ff]">{copied ? 'Copied' : 'Click to copy'}</span>
            </button>
            <p className="mt-2.5 text-[11px] text-gray-500">
              Sent by mistake? Tell me at{' '}
              <a href="https://x.com/dalinhuang" className="text-[#4db8ff] hover:underline" target="_blank" rel="noreferrer">
                x.com/dalinhuang
              </a>
            </p>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};
