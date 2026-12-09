// The edits marked to keep of a photo whose best isn't chosen yet. They stay
// on this device until the photo is answered, so a reload doesn't lose them.

const keyOf = (comparison: string, photo: string) =>
  `keepsake:edits:${comparison}:${photo}`;

/** The labels marked to keep, if any were marked before the answer. */
export const draftOf = (
  comparison: string,
  photo: string,
): ReadonlySet<string> | null => {
  try {
    const text = globalThis.localStorage.getItem(keyOf(comparison, photo));
    const labels: unknown = text === null ? null : JSON.parse(text);
    return Array.isArray(labels)
      ? new Set(labels.filter((label) => typeof label === 'string'))
      : null;
  } catch {
    // A browser that keeps nothing starts the photo with its answer.
    return null;
  }
};

export const keepDraft = (
  comparison: string,
  photo: string,
  kept: ReadonlySet<string> | null,
): void => {
  try {
    const key = keyOf(comparison, photo);
    if (kept === null) {
      globalThis.localStorage.removeItem(key);
    } else {
      globalThis.localStorage.setItem(key, JSON.stringify([...kept]));
    }
  } catch {
    // Then the marks last as long as the page does.
  }
};
