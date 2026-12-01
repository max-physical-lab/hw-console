// A light control card (look/components.css .card): its title as the card's head, then its children (checked as el's are).
import { checkChildren, el } from './dom.js';

/** @param {string} title @param {...(Node | string | number | null | undefined | false)} children @returns {HTMLElement} */
export function card(title, ...children) {
  checkChildren(`card("${title}")`, children, `card("${title}", ...nodes)`);
  return el('section', { class: 'card' }, el('h2', {}, title), ...children);
}
