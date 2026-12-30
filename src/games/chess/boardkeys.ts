// Keyboard access for 8x8 boards (chess and dama): one square is in the tab order at a time,
// arrow keys move between squares in screen order and Enter or Space acts like a click.
// The boards redraw by replacing their squares, so call decorate() after each redraw.

export interface KeyGrid { decorate(): void }

export function keyGrid(board: HTMLElement, label?: string): KeyGrid {
  let cur = 56; // screen index of the roving square (bottom-left to start)
  let inside = false; // keyboard focus is on the board, so a redraw should keep it there
  board.setAttribute("role", "group");
  if (label) board.setAttribute("aria-label", label);
  const cells = () => board.children as HTMLCollectionOf<HTMLElement>;
  board.addEventListener("focusin", (e) => {
    const i = Array.prototype.indexOf.call(cells(), e.target);
    if (i >= 0) { cur = i; inside = true; }
  });
  board.addEventListener("focusout", (e) => {
    const to = e.relatedTarget as Node | null;
    if (to && !board.contains(to)) inside = false;
  });
  board.addEventListener("pointerdown", () => { inside = false; });
  board.addEventListener("keydown", (e) => {
    const r = cur >> 3, c = cur & 7;
    let n = -1;
    if (e.key === "ArrowUp") n = r > 0 ? cur - 8 : cur;
    else if (e.key === "ArrowDown") n = r < 7 ? cur + 8 : cur;
    else if (e.key === "ArrowLeft") n = c > 0 ? cur - 1 : cur;
    else if (e.key === "ArrowRight") n = c < 7 ? cur + 1 : cur;
    else if (e.key === "Home") n = r * 8;
    else if (e.key === "End") n = r * 8 + 7;
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      inside = true;
      cells()[cur]?.click();
      return;
    }
    if (n < 0) return;
    e.preventDefault();
    cur = n;
    inside = true;
    decorate();
  });
  function decorate() {
    const cs = cells();
    for (let i = 0; i < cs.length; i++) {
      cs[i].tabIndex = i === cur ? 0 : -1;
      cs[i].setAttribute("role", "button");
    }
    if (inside && cs[cur] && document.activeElement !== cs[cur]) cs[cur].focus({ preventScroll: true });
  }
  return { decorate };
}
