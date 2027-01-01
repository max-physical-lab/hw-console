// The motor supply's switch on the Machine window (`power motor on|off`), shown while the host says how it stands (frame.host.power.motor).
// Off cuts a holding machine's supply, so it takes two presses, as Release does.
import { button, lockNode, retitle, tag } from '../ui.js';
import { inflight } from '../proto/inflight.js';

const KEY = 'power.motor';
const TITLE = { off: 'Give the motors power' }; // the on title is the machine's (its supply drops what it holds), given by the card

/** act: the card's command sender; twice, live: its two-press arming; busy: its busy label; titles: {on} the machine's on-title. */
/** @param {{ act: (action: string, extra?: Record<string, unknown>) => void, twice: (what: string, go: () => void) => void, live: (what: string) => boolean,
 *  busy: (node: HTMLElement, key: string, busyText: string, label: string, name: string) => void, titles?: { on?: string } }} o */
export function makeMotor({ act, twice, live, busy, titles = /** @type {{ on?: string }} */ ({}) }) {
  let at = /** @type {string | null | undefined} */ (null);
  const press = () => (at === 'off' ? act('motor', { state: 'on' }) : twice('motor', () => act('motor', { state: 'off' })));
  const node = tag(button('Motor on', () => {
    if (!inflight.asking(KEY))
      press();
  }), 'power.motor', 'power.motor');
  node.hidden = true;
  return {
    node,
    /** p: host.power or null; has: the host has the verb; why: what holds it (null: none) */
    paint(/** @type {{ motor?: string } | null} */ p, /** @type {boolean} */ has, /** @type {string | null} */ why) {
      at = p?.motor;
      node.hidden = !has || (at !== 'on' && at !== 'off');
      if (node.hidden)
        return;
      lockNode(node, why || null);
      node.classList.toggle('primary', at === 'off' && !why);
      retitle(node, at === 'on' ? titles.on ?? 'Cut the motors\' power' : TITLE[/** @type {'off'} */ (at)]);
      busy(node, KEY, 'Switching…', at === 'off' ? 'Motor on' : live('motor') ? 'Sure?' : 'Motor off', 'Motor');
    },
  };
}
