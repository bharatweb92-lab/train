# Deployment

The project is a pure static site — no build step, no bundler, no server code.

## Requirements

- Any static host. ES modules require HTTP(S) (never open `index.html` via `file://`).
- All asset paths are relative (`./core/...`, `./data/...`), so the site can be mounted at a domain root **or** a subpath.

## Vercel

```bash
cd bharat-rail-3d
npx vercel            # framework preset: Other · output dir: . (config in vercel.json)
npx vercel --prod
```

`vercel.json` sets clean URLs, `nosniff`, no-cache for `service-worker.js`, 1 h cache for data JSON.

## Netlify

```bash
cd bharat-rail-3d
npx netlify deploy --prod --dir .    # config in netlify.toml
```

Or drag-and-drop the project folder into Netlify Drop.

## GitHub Pages

Push the folder contents to a `gh-pages` branch (or `/docs` on `main`) and enable Pages. Modules work on `https://<user>.github.io/<repo>/` since all paths are relative. Note: the service worker scope is `./`, so it works from a subpath too.

## Self-hosted (nginx / any static server)

```bash
python3 -m http.server 8090      # quick local test
# nginx: root /srv/bharat-rail-3d; ensure .js is served as text/javascript (default)
```

## Service worker updates

Bump the `VERSION` constant at the top of `service-worker.js` (and `SW_VERSION` in `core/boot.js`) whenever you ship changed files. The worker wipes stale caches on activation; saved progress (localStorage) is never affected.

## Verification after deploy

1. Open the site, complete one journey stop; reload — progress persists.
2. DevTools → Application → Service Workers: "activated and running".
3. Switch DevTools to Offline and reload — the game must boot from cache.
4. Console must be free of red errors (warnings from GL drivers are normal on some GPUs).
