# Comma

A tuner PWA for musicians and theorists. Five screens: **Tune** (pitch, trace with vibrato, strobe, overtones), **Intervals** (pure ratios against a root), **Drone**, **Metronome** and **Loudness** (sound level, safe listening time and everyday comparisons). Everything runs on the device, and audio is never stored or sent.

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
- `public/js/metronome.js` schedules the clicks
- `public/js/loudness.js` turns microphone levels into decibels and safe listening times
- `public/js/app.js` connects it all to the screen

Font: Archivo, under the SIL Open Font License (see `public/fonts`).
