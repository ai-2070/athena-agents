// How a chat with nothing in it yet begins: a small temple front, with the one you talk to standing in its doorway.
import type { ReactNode } from 'react';
import { Temple } from '../ui/temple.tsx';

/** small: in a floating window, where the page's size would fill it. */
export function Doorway({ small = false, children }: { small?: boolean; children: ReactNode }) {
  return (
    <span className={`relative mx-auto block ${small ? 'w-40' : 'w-54'}`}>
      <Temple />
      {/* (the door in the drawing: 24% of its width, from 47% to 87% of its height) */}
      <span className="temple-door absolute inset-x-[38%] top-[48.5%] grid h-[38.5%] place-items-center">
        <span
          className={`grid place-items-center overflow-hidden rounded-[2px] leading-none ${small ? 'size-7.5 text-[21px]' : 'size-10 text-[28px]'}`}
        >
          {children}
        </span>
      </span>
    </span>
  );
}
