// The temple's drawings (architecture.ts) for React: a hidden box around the SVG text, which is made once per drawing.
import { memo, useMemo } from 'react';
import { capital, dome, laurel, pediment, temple } from './architecture.ts';
import type { Order } from './architecture.ts';

const Art = memo(function Art({ make, className = '' }: { make: () => string; className?: string }) {
  // (made once: every drawing takes ids of its own)
  const markup = useMemo(make, [make]);
  return (
    <span
      aria-hidden="true"
      className={`temple-piece ${className}`.trim()}
      // eslint-disable-next-line react/no-danger -- our own drawings (architecture.ts): no text from anyone is in them
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
});

const CAPITALS: Record<Order, () => string> = {
  doric: () => capital('doric'),
  ionic: () => capital('ionic'),
  corinthian: () => capital('corinthian'),
  gilded: () => capital('gilded'),
  broken: () => capital('broken'),
};
const wholePediment = () => pediment();
const plainPediment = () => pediment({ crown: false });

/** What a column carries, as wide as the column. */
export const Capital = ({ order, className = '' }: { order: Order; className?: string }) => (
  <Art make={CAPITALS[order]} className={`capital ${className}`.trim()} />
);
/** The gable over a dialog (plain: without the leaves on its roof). It hangs above its parent, which must be positioned. */
export const Pediment = ({ plain = false, className = '' }: { plain?: boolean; className?: string }) => (
  <Art make={plain ? plainPediment : wholePediment} className={`pediment ${className}`.trim()} />
);
/** A temple front; what stands in its doorway goes on top (EmptyState). */
export const Temple = ({ className = '' }: { className?: string }) => <Art make={temple} className={className} />;
/** The Pantheon's dome from below, its oculus in the middle. */
export const Dome = ({ className = '' }: { className?: string }) => <Art make={dome} className={className} />;
/** A laurel wreath around what stands in its middle: something finished, or nothing left to do. */
export const Laurel = ({ className = '' }: { className?: string }) => <Art make={laurel} className={className} />;
