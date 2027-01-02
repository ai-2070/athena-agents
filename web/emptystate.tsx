// A page or section with nothing in it yet: a small temple with the page's icon in its doorway, saying what
// will show up there.
import type { ReactNode } from 'react';
import { Icon } from './ui/react.tsx';
import { Temple } from './ui/temple.tsx';

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state flex flex-col items-center gap-1.5 px-6 py-10 text-center">
      <span className="relative mb-3 block w-50">
        <Temple />
        {/* what the page keeps stands in the doorway */}
        <span className="temple-door absolute inset-x-0 top-[49%] grid h-[38%] place-items-center">
          <Icon name={icon} size={24} />
        </span>
      </span>
      <p className="m-0 font-brand text-[17px] leading-snug font-semibold tracking-[0.01em] text-ink">{title}</p>
      {children ? <p className="m-0 max-w-[52ch] text-[13px] leading-relaxed text-dim">{children}</p> : null}
      {action ? <div className="mt-2.5">{action}</div> : null}
    </div>
  );
}
