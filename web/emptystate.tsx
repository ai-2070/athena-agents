// A page or section with nothing in it yet: a quiet dashed box with the page's icon, saying what will show up there.
import type { ReactNode } from 'react';
import { Icon } from './ui/react.tsx';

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
    <div className="empty-state flex flex-col items-center gap-1.5 rounded-box border border-dashed border-line-2 px-6 py-10 text-center">
      <span className="mb-1.5 grid size-10 place-items-center rounded-[10px] border border-line bg-panel-2 text-icon">
        <Icon name={icon} size={18} />
      </span>
      <p className="m-0 text-[14px] font-semibold text-ink">{title}</p>
      {children ? <p className="m-0 max-w-[52ch] text-[13px] leading-relaxed text-dim">{children}</p> : null}
      {action ? <div className="mt-2.5">{action}</div> : null}
    </div>
  );
}
