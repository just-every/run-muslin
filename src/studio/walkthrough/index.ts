import { player } from "./player.ts";
import { styles } from "./styles.ts";

export type Tour = {
  title: string;
  steps: { media: string; caption: string; alt: string }[];
  cta: string;
  href: string;
  frameOrigins: string[];
};

const shareRoute = /^\/share\/([a-zA-Z0-9_-]+)(?:\/|$)/;

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function ctaUrl(value: string, page: URL): string | undefined {
  if (typeof value !== "string" || value.includes("\\")) return;
  const local = value.startsWith("/") && !value.startsWith("//");
  if (!local && !/^https:\/\//i.test(value)) return;
  try {
    const url = new URL(value, page);
    if (url.username || url.password) return;
    if (local ? url.origin !== page.origin : url.protocol !== "https:") return;
    return url.href;
  } catch {
    return;
  }
}

function ancestors(values: string[]): string | undefined {
  if (!Array.isArray(values)) return;
  const origins = new Set<string>();
  for (const value of values) {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" && url.protocol !== "http:") return;
      if (!/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(url.hostname)) return;
      if (value !== url.origin && value !== url.origin + "/") return;
      origins.add(url.origin);
    } catch {
      return;
    }
  }
  return origins.size ? [...origins].join(" ") : "'none'";
}

function unavailable(request: Request, status: number): Response {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
  });
  if (status === 405) headers.set("Allow", "GET, HEAD");
  return new Response(request.method === "HEAD" ? null : "This walkthrough is unavailable.", {
    status, headers,
  });
}

export function walkthrough(request: Request, data: Tour): Response {
  if (request.method !== "GET" && request.method !== "HEAD") return unavailable(request, 405);

  const page = new URL(request.url);
  const placement = shareRoute.exec(page.pathname)?.[1];
  if (!placement) return unavailable(request, 404);
  if (!data || typeof data.title !== "string" || !data.title.trim() ||
      typeof data.cta !== "string" || !data.cta.trim() ||
      !Array.isArray(data.steps) || data.steps.length === 0) return unavailable(request, 500);

  const href = ctaUrl(data.href, page);
  const frameAncestors = ancestors(data.frameOrigins);
  if (!href || !frameAncestors) return unavailable(request, 500);

  const steps: Tour["steps"] = [];
  for (const [index, step] of data.steps.entries()) {
    const media = `/share/${placement}/media/${index}`;
    if (step?.media !== media || typeof step.caption !== "string" ||
        typeof step.alt !== "string" || !step.alt.trim()) return unavailable(request, 500);
    steps.push({ media, caption: step.caption, alt: step.alt });
  }

  const nonce = crypto.randomUUID();
  const headers = {
    "Cache-Control": "private, no-store",
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": [
      "default-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "connect-src 'self'",
      "img-src 'self'",
      "media-src 'self'",
      `script-src 'nonce-${nonce}'`,
      `style-src 'nonce-${nonce}'`,
      `frame-ancestors ${frameAncestors}`,
    ].join("; "),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-DNS-Prefetch-Control": "off",
  };
  if (request.method === "HEAD") return new Response(null, { headers });

  const title = escapeHtml(data.title);
  const stepData = JSON.stringify(steps).replaceAll("<", "\\u003c");
  return new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style nonce="${nonce}">${styles}</style>
</head>
<body>
<main>
  <article aria-labelledby="tour-title">
    <h1 id="tour-title">${title}</h1>
    <div class="stage">
      <div id="media" class="media"></div>
      <button id="start" class="primary" type="button" hidden>Start walkthrough</button>
      <p id="media-status" class="media-status" role="status"></p>
      <noscript>Enable JavaScript to play this walkthrough.</noscript>
    </div>
    <div class="step-copy" aria-live="polite" aria-atomic="true">
      <p id="position" class="position" tabindex="-1"></p>
      <p id="caption" class="caption"></p>
    </div>
    <footer>
      <nav id="navigation" aria-label="Walkthrough steps" hidden>
        <button id="previous" type="button">Previous</button>
        <button id="next" type="button">Next</button>
      </nav>
      <a class="cta primary" href="${escapeHtml(href)}" rel="noreferrer">${escapeHtml(data.cta)}</a>
    </footer>
  </article>
</main>
<script nonce="${nonce}">
const steps = ${stepData};
${player}
</script>
</body>
</html>`, { headers });
}
