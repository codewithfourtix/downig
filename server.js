import express from "express";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  createWriteStream,
  createReadStream,
} from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import https from "node:https";
import archiver from "archiver";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

const BIN_DIR = path.join(__dirname, "bin");
const YTDLP = path.join(BIN_DIR, "yt-dlp.exe");
const YTDLP_URL =
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ---- Make sure yt-dlp.exe exists (downloads once on first run) ----
function downloadFile(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error("Too many redirects"));
    https
      .get(url, { headers: { "User-Agent": "downig" } }, (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          return resolve(downloadFile(res.headers.location, dest, redirects + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Download failed: HTTP ${res.statusCode}`));
        }
        const file = createWriteStream(dest);
        res.pipe(file);
        file.on("finish", () => file.close(resolve));
        file.on("error", reject);
      })
      .on("error", reject);
  });
}

async function ensureYtDlp() {
  if (!existsSync(BIN_DIR)) mkdirSync(BIN_DIR, { recursive: true });
  if (existsSync(YTDLP)) return;
  console.log("First run: downloading yt-dlp.exe ...");
  await downloadFile(YTDLP_URL, YTDLP);
  console.log("yt-dlp.exe ready.");
}

function isInstagramUrl(url) {
  try {
    const u = new URL(url);
    return /(^|\.)instagram\.com$/.test(u.hostname);
  } catch {
    return false;
  }
}

// Run yt-dlp once into `outDir`. Resolves with stderr text; rejects on non-zero exit.
function runYtDlp(url, outDir, cookieArgs) {
  return new Promise((resolve, reject) => {
    const args = [
      "--no-warnings",
      "--no-progress",
      // No -f restriction: lets reels/videos AND photo posts/carousels all work
      // without needing ffmpeg. Prefer mp4 when there's a choice.
      "-S",
      "ext:mp4:m4a,res,br",
      "-o",
      path.join(outDir, "%(autonumber)03d.%(ext)s"),
      ...cookieArgs,
      url,
    ];
    const child = spawn(YTDLP, args, { windowsHide: true });
    let err = "";
    child.stderr.on("data", (d) => (err += d.toString()));
    child.stdout.on("data", () => {}); // drain
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(err) : reject(new Error(err || `exit ${code}`))
    );
  });
}

async function downloadedFiles(dir) {
  if (!existsSync(dir)) return [];
  const names = await readdir(dir);
  const out = [];
  for (const n of names) {
    const p = path.join(dir, n);
    const s = await stat(p);
    if (s.isFile() && s.size > 0) out.push(p);
  }
  return out.sort();
}

// ---- Download endpoint ----
app.get("/api/download", async (req, res) => {
  const url = req.query.url;
  if (!url || !isInstagramUrl(url)) {
    return res.status(400).send("Please provide a valid instagram.com link.");
  }

  try {
    await ensureYtDlp();
  } catch (e) {
    return res.status(500).send("Could not set up yt-dlp: " + e.message);
  }

  const tmp = path.join(os.tmpdir(), "downig-" + Date.now() + "-" + process.pid);
  mkdirSync(tmp, { recursive: true });

  // Instagram requires a logged-in session for ~everything now. In order of
  // reliability on Windows:
  //   1. a cookies.txt file you exported (most reliable — survives Chrome's
  //      app-bound cookie encryption that breaks --cookies-from-browser).
  //   2. Firefox login cookies (Chrome/Edge can't be read on Win 11 anymore).
  //   3. anonymous (rarely works, kept as a last resort for public stuff).
  const COOKIES_FILE = process.env.COOKIES_FILE || path.join(__dirname, "cookies.txt");
  const attempts = [];
  if (existsSync(COOKIES_FILE)) attempts.push(["--cookies", COOKIES_FILE]);
  attempts.push(["--cookies-from-browser", "firefox"]);
  attempts.push(["--cookies-from-browser", "chrome"]);
  attempts.push(["--cookies-from-browser", "edge"]);
  attempts.push([]);

  let lastErr = "";
  let files = [];
  try {
    for (const cookieArgs of attempts) {
      try {
        await runYtDlp(url, tmp, cookieArgs);
      } catch (e) {
        lastErr = e.message;
      }
      files = await downloadedFiles(tmp);
      if (files.length) break;
    }

    if (!files.length) {
      const needsLogin = /login|rate-limit|empty media|private|cookies|DPAPI/i.test(
        lastErr
      );
      const hint = needsLogin
        ? "\n\nInstagram needs a logged-in session to download this.\nFix (one time): export your Instagram cookies to a file named cookies.txt and put it in the app folder.\nUse the \"Get cookies.txt LOCALLY\" browser extension while logged into instagram.com, then restart the app. See the README."
        : "";
      res
        .status(500)
        .send(
          "Couldn't download that link. It may be removed or unsupported." +
            hint +
            "\n\n" +
            lastErr.slice(-800)
        );
      return;
    }

    // Single file → send directly with its real extension.
    if (files.length === 1) {
      const f = files[0];
      const ext = path.extname(f) || ".bin";
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="instagram-${Date.now()}${ext}"`
      );
      await new Promise((resolve, reject) => {
        const rs = createReadStream(f);
        rs.on("error", reject);
        res.on("finish", resolve);
        res.on("close", resolve);
        rs.pipe(res);
      });
      return;
    }

    // Multiple files (carousel) → zip them on the fly.
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="instagram-${Date.now()}.zip"`
    );
    await new Promise((resolve, reject) => {
      const zip = archiver("zip", { zlib: { level: 6 } });
      zip.on("error", reject);
      res.on("close", resolve);
      zip.pipe(res);
      files.forEach((f, i) => {
        const ext = path.extname(f) || ".bin";
        zip.file(f, { name: `item-${String(i + 1).padStart(2, "0")}${ext}` });
      });
      zip.finalize();
    });
  } catch (e) {
    if (!res.headersSent) res.status(500).send("Error: " + e.message);
  } finally {
    rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
});

app.listen(PORT, () => {
  console.log(`\n  downig running →  http://localhost:${PORT}\n`);
});
