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
