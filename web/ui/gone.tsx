// What a page shows instead of an item it couldn't load.

/** "That agent no longer exists.", or what went wrong when it is still there, with a way back. */
export function Gone({ what, error, href, back }: { what: string; error?: unknown; href: string; back: string }) {
  const gone = error == null || (error as { status?: number }).status === 404;
  return (
    <div>
      <p>{gone ? `That ${what} no longer exists.` : `Couldn’t load the ${what}: ${(error as Error).message}`}</p>{' '}
      <a href={href}>{back}</a>
    </div>
  );
}
