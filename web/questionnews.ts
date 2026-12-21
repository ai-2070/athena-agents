// Which of the questions agents wait on are news, so the Needs you drawer opens for them. Questions belong
// to a project: those already waiting in one you switch to are not news (switching keeps the page as it was),
// and neither are those waiting when the page opened.

/** A watcher: give it the open project and the waiting questions' ids each time; it returns the new ones. */
export function questionNews(): (project: string, ids: readonly string[]) => string[] {
  let seen: Set<string> | null = null;
  let seenProject = '';
  return (project, ids) => {
    const news = seen && project === seenProject ? ids.filter((id) => !seen!.has(id)) : [];
    seen = new Set(ids);
    seenProject = project;
    return news;
  };
}
