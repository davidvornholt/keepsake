// Where the keyboard is: a click on a control leaves it where it was, and the
// list of keys comes and goes.

/** A click keeps the keyboard where it was, so Enter and K still answer. */
export const keepFocus = (event: { preventDefault: () => void }) =>
  event.preventDefault();

/** The list of keys, found by its id from both bars and the `?` key. */
const listOf = (id: string) =>
  document.querySelector<HTMLElement>(`#${CSS.escape(id)}`);

/** Shows or hides the list of keys. */
export const toggleShortcuts = (id: string) => listOf(id)?.togglePopover();

/** Hides the list of keys, and says whether it was shown. */
export const hideShortcuts = (id: string): boolean => {
  const list = listOf(id);
  if (list?.matches(':popover-open') !== true) {
    return false;
  }
  list.hidePopover();
  return true;
};
