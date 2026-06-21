# downig — Instagram downloader

Paste an Instagram **reel / video post / photo / carousel** link and download it.
Local web app, runs on your machine. Built on [yt-dlp](https://github.com/yt-dlp/yt-dlp).

## Run

```bash
npm install
npm start
```

Open **http://localhost:3000**, paste a link, hit Download.

On first run it auto-downloads `yt-dlp.exe` into `bin/`. Single items download
directly (`.mp4` / `.jpg`); carousels come down as a `.zip`.

## Important: Instagram requires login now

Instagram no longer serves media to logged-out requests — without a session you
get an empty (0-byte) file. So you need to give the app your Instagram login
**once**, via a `cookies.txt` file. (On Windows, reading cookies straight from
Chrome/Edge no longer works — they're encrypted — so the file is the reliable way.)

### One-time setup

1. Log into **instagram.com** in your browser.
2. Install the **“Get cookies.txt LOCALLY”** extension
   ([Chrome](https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc) /
   Firefox).
3. On instagram.com, click the extension → **Export** → save the file as
   **`cookies.txt`** in this app's folder (next to `server.js`).
4. Restart the app (`npm start`).

That's it — it'll work for everything you can see while logged in, including
private accounts you follow.

> `cookies.txt` is your login — it's gitignored and must **never** be committed
> or shared. You can also point elsewhere with `COOKIES_FILE=/path/to/cookies.txt`.

If no `cookies.txt` is present the app also tries Firefox's login cookies as a
fallback.

## Notes

- Personal use only. Don't bulk-scrape — that breaks Instagram's ToS.
- Built with Node + Express; no data leaves your machine.
