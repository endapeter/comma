# Comma

A tuner PWA for musicians and theorists. Three screens: **Tune** (pitch, trace with vibrato, strobe, overtones), **Intervals** (pure ratios against a root) and **Drone**. Everything runs on the device, and audio is never stored or sent.

## Deploy
Static files, no build step. On Cloudflare Pages: framework preset *None*, empty build command, output folder `public`, production branch `main`.

**On every release, change `VERSION` in `public/sw.js`.** Installed copies keep the old files until it changes.

## Work on it
```
npm start   # serves public/ on http://localhost:8080
npm test    # pitch accuracy and tuning math
```

- `public/js/pitch.js` finds pitch, overtones and vibrato
- `public/js/tuning.js` holds temperaments, spelling, transposition, ratios and Scala import
- `public/js/drone.js` plays the drone
- `public/js/app.js` connects it all to the screen

Fonts: Newsreader (notes, intervals, ratios) and Figtree (measurements, controls), both under the SIL Open Font License (see `public/fonts`).
