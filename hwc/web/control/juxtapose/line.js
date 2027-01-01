// A read-only line to another hub (hwc/1 /ws): it hears hellos and frames and has no way to say anything. No `?role=gui`, so the hub
// never takes it for a person's page; it holds no lease. Redials while open; close() ends it.
import { policy } from '../policy.js';

const RETRY_MS = 1000;

/** @param {string} url @param {{ onHello: (m: any) => void, onFrame: (m: any) => void, onDown: () => void, open?: (url: string) => WebSocket }} o */
export function readLine(url, { onHello, onFrame, onDown, open = (u) => new WebSocket(u) }) {
  let ws = /** @type {WebSocket | null} */ (null), timer = /** @type {any} */ (0), done = false;
  const dial = () => {
    const s = ws = open(url);
    s.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.type === 'frame') onFrame(m);
      else if (m.type === 'hello') onHello(m);
    };
    s.onclose = () => {
      if (done || s !== ws) return;
      onDown();
      timer = policy.after(dial, RETRY_MS);
    };
  };
  dial();
  return {
    close() {
      done = true;
      policy.clear(timer);
      ws?.close();
    },
  };
}
