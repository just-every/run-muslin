export const styles = `
:root {
  color-scheme: light;
  --mulberry: #691948;
  --rose: #e7527c;
  --blush: #fae1eb;
  --paper: #fffaf7;
  color: #351a29;
  background: var(--paper);
  font: 1rem/1.5 system-ui, sans-serif;
}

*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; }
main { max-width: 64rem; margin: 0 auto; padding: clamp(1rem, 4vw, 3rem); }

article {
  padding: clamp(0.875rem, 3vw, 2rem);
  border: 1px solid #e5b8cb;
  border-top: 0.25rem solid var(--rose);
  border-radius: 1.25rem;
  background: #fff;
  overflow-wrap: anywhere;
}
h1 {
  margin: 0 0 0.875rem;
  color: var(--mulberry);
  font-size: clamp(1.5rem, 1.125rem + 1.5vw, 2.5rem);
  line-height: 1.16;
}

.stage {
  display: grid;
  place-items: center;
  position: relative;
  aspect-ratio: 16 / 9;
  min-height: 9rem;
  overflow: hidden;
  border-radius: 0.75rem;
  background: var(--blush);
}
.stage > * { grid-area: 1 / 1; }
.stage > button, .stage > noscript { z-index: 1; }
.media { position: absolute; inset: 0; }
.media img, .media video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.media video { background: #351a29; }
.media-status {
  pointer-events: none;
  position: relative;
  margin: 0.5rem;
  padding: 0.375rem 0.75rem;
  border-radius: 0.375rem;
  background: var(--paper);
  text-align: center;
}
.step-copy { margin-block: 0.875rem; }
.position { margin: 0; color: var(--mulberry); font-weight: 700; }
.caption { margin: 0.25rem 0 0; white-space: pre-wrap; }
.media-status:empty {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  padding: 0;
  clip-path: inset(50%);
}
.position:empty, .caption:empty { display: none; }

footer, nav { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
footer { justify-content: space-between; }
button, .cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  max-width: 100%;
  padding: 0.5rem 0.875rem;
  border: 1px solid var(--mulberry);
  border-radius: 0.5rem;
  background: #fff;
  color: var(--mulberry);
  font: inherit;
  font-weight: 700;
  text-align: center;
  text-decoration: none;
  cursor: pointer;
}
button[aria-disabled="true"] {
  border-color: #a98598;
  color: #634352;
  cursor: default;
}
button:hover:not([aria-disabled="true"]), .cta:hover { background: var(--blush); }
.primary, .primary:hover:not([aria-disabled="true"]), .cta.primary:hover {
  background: var(--mulberry);
  color: #fff;
}
.primary:hover { text-decoration: underline; }
:focus-visible { outline: 2px solid var(--mulberry); outline-offset: 3px; }

@media (max-width: 30rem) {
  footer { align-items: stretch; flex-direction: column; }
  nav > button { flex: 1; }
}
`;
