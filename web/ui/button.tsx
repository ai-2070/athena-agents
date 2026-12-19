import type { ComponentPropsWithoutRef } from 'react';
import { buttonClass, iconButtonClass } from './classes.ts';
import type { ButtonSize, ButtonVariant, IconButtonVariant } from './classes.ts';

export { buttonClass, iconButtonClass } from './classes.ts';
export type { ButtonSize, ButtonVariant, IconButtonVariant } from './classes.ts';

interface Appearance {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}

/** An action in the app's shared style. */
export function Button({ variant, size, className, ...props }: Appearance & ComponentPropsWithoutRef<'button'>) {
  // eslint-disable-next-line react/button-has-type -- callers pass it
  return <button className={buttonClass(variant, size, className)} {...props} />;
}

/** A navigation link that looks like a button. */
export function ButtonLink({ variant, size, className, ...props }: Appearance & ComponentPropsWithoutRef<'a'>) {
  // eslint-disable-next-line jsx-a11y/anchor-has-content -- callers pass it
  return <a className={buttonClass(variant, size, className)} {...props} />;
}

/** An icon-only action. Callers supply an accessible name. */
export function IconButton({
  variant,
  className = '',
  ...props
}: { variant?: IconButtonVariant } & ComponentPropsWithoutRef<'button'>) {
  // eslint-disable-next-line react/button-has-type -- callers pass it
  return <button className={iconButtonClass(variant, className)} {...props} />;
}
