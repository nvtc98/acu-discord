export type Child = Node | string;

/** Text only ever goes in as text nodes: names come from players. */
export function el(tag: string, className = "", ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

export function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el("button", className, label) as HTMLButtonElement;
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/** Text with *stress* and **stronger stress**, as the chat writes it. */
export const emphasised = (text: string): Child[] =>
  text
    .split(/(\*\*.+?\*\*|\*.+?\*)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**") ? el("strong", "", part.slice(2, -2)) : part.startsWith("*") ? el("em", "", part.slice(1, -1)) : part,
    );

/** A round picture of a player, or their initial when there is none (or it fails to load). */
export function avatar(name: string, url: string | null): HTMLElement {
  const initial = el("span", "avatar", [...name][0]?.toUpperCase() ?? "?");
  initial.setAttribute("aria-hidden", "true");
  if (!url) return initial;
  const image = document.createElement("img");
  image.className = "avatar";
  image.alt = "";
  image.onerror = () => image.replaceWith(initial);
  image.src = url;
  return image;
}

/** Draws something anew, and gives the focus back to what stands where it was. */
export function keepFocus(root: ParentNode, draw: () => void): void {
  const held = document.activeElement as HTMLElement | null;
  const key = held && root.contains(held) ? held.dataset.key : undefined;
  draw();
  if (key && !held!.isConnected) root.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
}
