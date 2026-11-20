export const TARGETS = {
  cloudflare: { bundle: "dist/client" },
  vercel: { bundle: ".vercel/output/static" },
};

export function targetFrom(argv) {
  return argv.includes("--vercel") ? "vercel" : "cloudflare";
}

export function isLoopbackUrl(value) {
  let hostname;
  try {
    ({ hostname } = new URL(value));
  } catch {
    return false;
  }
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "0.0.0.0" ||
    hostname === "[::1]" ||
    hostname === "::1" ||
    hostname.endsWith(".localhost")
  );
}

export function tomlApiUrl(toml) {
  return toml?.match(/^\s*PUBLIC_API_URL\s*=\s*["']([^"']+)["']/m)?.[1];
}

/**
 * The PUBLIC_API_URL a build bakes in. A Cloudflare build reads wrangler.toml
 * over the shell; a Vercel build reads only the shell, so the shell's value
 * comes first and wrangler.toml is the fallback.
 */
export function apiUrlFor(target, { env, toml }) {
  if (target === "vercel") return env.PUBLIC_API_URL?.trim() || tomlApiUrl(toml);
  return tomlApiUrl(toml);
}

export function loopbacksIn(text) {
  return [...text.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/g)].map((m) => m[0]);
}
