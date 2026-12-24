/** Leaves the keyboard on the field that asks for it or, without one, on the heading of the page. */
export function focusPage() {
  requestAnimationFrame(() => {
    const target =
      document.querySelector<HTMLElement>('[autofocus]') ??
      document.querySelector<HTMLElement>('h1');
    target?.focus({ preventScroll: true });
  });
}

/** What had the focus gets it back if its screen loses it, as when a control is disabled or removed. */
export function rememberFocus() {
  const focused = document.activeElement;
  return () => {
    // The timeout leaves Angular time to enable or remove the controls in that frame.
    requestAnimationFrame(() => setTimeout(giveBack));
  };

  function giveBack() {
    const isLost = !document.activeElement || document.activeElement === document.body;
    if (isLost && focused instanceof HTMLElement && focused.isConnected) focused.focus();
  }
}
