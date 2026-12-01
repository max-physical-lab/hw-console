// A light control card (look/components.css .card): its title as the card's head, then its children (checked as el's are). The
// title is a non-empty string or a node; anything else throws, naming card.
import { checkChildren, el, isNode } from './dom.js';
import { describe, fail } from './errors.js';

/** @param {string | Node} title @param {...(Node | string | number | null | undefined | false)} children @returns {HTMLElement} */
export function card(title, ...children) {
  const who = typeof title === 'string' ? `card("${title}")` : 'card';
  if (!((typeof title === 'string' && title !== '') || isNode(title))) {
    throw fail(who, `title must be a non-empty string or a node, got ${describe(title)}`, 'e.g. card("Recorded run", ...nodes)');
  }
  checkChildren(who, children, typeof title === 'string' ? `card("${title}", ...nodes)` : 'card(title, ...nodes)');
  return el('section', { class: 'card' }, el('h2', {}, title), ...children);
}
