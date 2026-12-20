# Prism website

Static site: `index.html` (home; the hero prism is live WebGL in `prism.js`, three.js from jsDelivr), `privacy.html` (privacy policy, required by the Chrome Web Store),
`styles.css`, icons. No build step. `vercel.json` serves `/privacy` without the `.html`.

## Deploy to Vercel

From this folder:

```sh
vercel login        # once
vercel              # preview deployment
vercel --prod       # production
```

Or in the Vercel dashboard: New Project → import the repo → Root Directory `marketing/site` →
Framework preset "Other" → no build command.

## After the store listing is live

Every "Add to Chrome" link carries `data-store`. Replace their `href`
(`https://chromewebstore.google.com/`) with the listing's link, in `index.html` and `privacy.html`.
Then put the site's address in `STORE.md` (`{{SITE}}`): privacy policy = `<site>/privacy`.

## Preview locally

```sh
python3 -m http.server 5190   # then open http://localhost:5190
```
