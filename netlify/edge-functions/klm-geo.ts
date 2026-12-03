/* Key Leads Media — region tag for the consent loader.
 * ---------------------------------------------------------------------------
 * consent.js decides whether to withhold GA4 from a visitor based on
 * window.KLM_REGION. That has to be known BEFORE the first tracker could fire,
 * which rules out any client-side geo lookup: by the time a fetch to an IP-geo
 * API came back, GA4 would already have run. So it is stamped in at the edge.
 *
 * LOAD-BEARING. Remove this, or stop it matching HTML routes, and KLM_REGION
 * is undefined -- consent.js then treats an EEA visitor like a US one and
 * loads GA4 before consent. The file is the GDPR cover, not decoration.
 *
 * Deliberate: unknown geo FAILS OPEN (treated as non-EEA). These are South
 * Florida service businesses whose EEA traffic is near nil, and failing closed
 * would silently kill US measurement the first time Netlify's geo data
 * hiccuped. realtormayweather is the one to watch -- South Florida real estate
 * does draw European buyers -- so revisit if EEA traffic ever shows up in GA4.
 */
import type { Config, Context } from "@netlify/edge-functions";

export default async (_request: Request, context: Context) => {
  const res = await context.next();

  const type = res.headers.get("content-type") || "";
  if (!type.includes("text/html")) return res;

  const code = context.geo?.country?.code ?? "";

  return new HTMLRewriter()
    .on("head", {
      element(el) {
        // Prepended so it is set before any deferred script evaluates.
        el.prepend(
          `<script>window.KLM_REGION=${JSON.stringify(code)};</script>`,
          { html: true }
        );
      },
    })
    .transform(res);
};

export const config: Config = {
  path: "/*",
  excludedPath: [
    "/assets/*", "/images/*", "/img/*", "/fonts/*",
    "/*.js", "/*.css", "/*.json", "/*.xml", "/*.txt",
    "/*.png", "/*.jpg", "/*.jpeg", "/*.webp", "/*.avif", "/*.svg", "/*.ico",
    "/*.woff", "/*.woff2", "/*.pdf", "/*.mp4",
  ],
};
