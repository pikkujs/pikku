import { statusFill, token } from './colors'

/** The graph's own stylesheet. It reads host tokens through `token`, so it
 *  renders complete in a host that defines no variables at all. */
export const graphStyles = `
.pkwg-root { background: ${token.background}; }
.pkwg-root .react-flow__handle { opacity: 0; pointer-events: none; }
.pkwg-root .react-flow__edge-path { stroke-linecap: round; }
.pkwg-node { position: relative; overflow: visible; }
.pkwg-tile {
  position: relative; display: grid; place-items: center; box-sizing: border-box;
  border: 1px solid ${token.border}; border-radius: var(--pikku-node-radius, 10px);
  background: ${token.card}; color: ${token.foreground};
  box-shadow: 0 2px 6px rgb(14 31 36 / 0.08); cursor: default;
}
.pkwg-tile[data-clickable] { cursor: pointer; }
.pkwg-node[data-painted] .pkwg-tile { color: #fff; border-color: transparent; }
.pkwg-accent {
  position: absolute; top: -1px; bottom: -1px; right: -1px; width: 4px;
  border-top-right-radius: var(--pikku-node-radius, 10px);
  border-bottom-right-radius: var(--pikku-node-radius, 10px);
}
.pkwg-node[data-painted] .pkwg-accent { background: rgb(255 255 255 / 0.45); }
.pkwg-node[data-highlight='focused'] .pkwg-tile { outline: 2px solid ${token.ring}; outline-offset: 3px; }
.pkwg-node[data-highlight='referenced'] .pkwg-tile { outline: 2px dashed ${token.ring}; outline-offset: 3px; }
.pkwg-node[data-node-status='compensating'] .pkwg-tile { animation: pkwg-pulse 1.4s ease-in-out infinite; }
@keyframes pkwg-pulse { 50% { opacity: 0.55; } }
@media (prefers-reduced-motion: reduce) { .pkwg-node .pkwg-tile { animation: none !important; } }
.pkwg-label { position: absolute; font-size: 12px; line-height: 1.3; pointer-events: none; overflow-wrap: anywhere; }
.pkwg-label b, .pkwg-label small {
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
}
.pkwg-label b { font-weight: 600; color: ${token.foreground}; }
.pkwg-node[data-not-reached] .pkwg-label b { color: ${token.muted}; }
.pkwg-label small { margin-top: 1px; font: 11px/1.3 ${token.mono}; color: ${token.muted}; }
.pkwg-undoline { display: block; margin-top: 3px; font-size: 11.5px; font-weight: 600; color: ${token.warnInk}; }
.pkwg-undoline[data-s='compensation_failed'] { color: ${token.badInk}; }
.pkwg-undo {
  position: absolute; top: -8px; right: -8px; display: grid; place-items: center;
  width: 20px; height: 20px; box-sizing: border-box; border-radius: 50%;
  border: 2px solid ${token.card}; background: ${statusFill.compensating}; color: #fff;
}
.pkwg-undo[data-s='compensation_failed'] { background: ${statusFill.compensation_failed}; }
.pkwg-undo[data-s='can'] { background: var(--pikku-node-undo-badge, var(--muted, #e7ebf0)); color: ${token.foreground}; }
.pkwg-handle-label { position: absolute; white-space: nowrap; padding: 0 4px; font-size: 11px; color: ${token.muted}; background: ${token.background}; }
.pkwg-edge-label {
  position: absolute; pointer-events: all; white-space: nowrap; padding: 0 4px; border-radius: 3px;
  font-size: 11px; line-height: 16px; color: ${token.muted}; background: ${token.background};
}
`
