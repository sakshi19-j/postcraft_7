require("dotenv").config();
const express = require("express");
const cors    = require("cors");
const { v4: uuidv4 } = require("uuid");
const cron    = require("node-cron");
const fs      = require("fs");
const path    = require("path");
const multer  = require("multer");

const DB_FILE  = "./db.json";
const instagram = require("./platforms/instagram");
const linkedin  = require("./platforms/linkedin");
const twitter   = require("./platforms/twitter");
const facebook  = require("./platforms/facebook");

const app = express();
app.use(cors());
app.use(express.json());

// Serve uploaded files as static — so Instagram/Facebook can fetch them via URL
const UPLOADS_DIR = path.join(__dirname, "uploads");
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR);
app.use("/uploads", express.static(UPLOADS_DIR));

// Multer config — store with original extension, max 50MB
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename:    (req, file, cb) => {
    const ext = path.extname(file.originalname) || (file.mimetype.includes('video') ? '.mp4' : '.jpg');
    cb(null, `${uuidv4()}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });


/* ================================
   DB HELPERS
================================ */

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ scheduled: [] }));
  }
  return JSON.parse(fs.readFileSync(DB_FILE));
}

function saveDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}


/* ================================
   SAVE TOKEN ENDPOINT
   FIX: lets the browser push a new token to the server
   so the server always has a valid token without restarting.
================================ */

app.post("/save-token", (req, res) => {
  const { token, expiry, accountId, fbToken, fbPageId, liToken, liUrn } = req.body;
  if (!token)     return res.status(400).json({ error: "token required" });
  if (!accountId) return res.status(400).json({ error: "accountId required" });

  instagram.saveToken(
    token,
    expiry || Date.now() + 60 * 24 * 60 * 60 * 1000,
    accountId
  );

  if (fbToken && fbPageId) {
    facebook.saveCredentials(fbToken, fbPageId);
  }

  if (liToken && liUrn) {
    linkedin.saveCredentials(liToken, liUrn);
  }

  console.log("✅ Token + Account ID updated via API");
  res.json({ saved: true });
});


/* ================================
   UPLOAD MEDIA
   Saves file locally and returns a public URL
   so Instagram/Facebook can fetch it.
   NOTE: requires your server to be publicly accessible
   for Instagram/Facebook to reach the URL.
   For local testing, use ngrok: ngrok http 5000
================================ */

app.post("/upload", upload.single("media"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const host = process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`;
  const url  = `${host}/uploads/${req.file.filename}`;

  console.log(`📁 File uploaded: ${req.file.filename} (${(req.file.size / 1024).toFixed(1)} KB)`);
  console.log(`🔗 Public URL: ${url}`);

  res.json({ url, filename: req.file.filename });
});


/* ================================
   GENERATE CAPTION FROM IMAGE
   Calls Claude Vision API server-side (avoids CORS).
   Receives base64 image + optional user hint from client.
================================ */

app.post("/caption", async (req, res) => {
  const { imageBase64, hint } = req.body;
  if (!imageBase64) return res.status(400).json({ error: "imageBase64 required" });

  const instruction = hint
    ? `The user wants to post this image with this context: "${hint}". Write a personalized, engaging social media caption based on what you actually see in the image. Include relevant emojis and hashtags. Reply with just the caption.`
    : `Look at this image carefully and write a personalized, engaging social media caption based on what you actually see — the subject, mood, colors, setting, and feel. Include relevant emojis and hashtags. Reply with just the caption.`;

  try {
    const axios = require("axios");
    const response = await axios.post(
      "https://api.anthropic.com/v1/messages",
      {
        model: "claude-haiku-4-5-20251001",
        max_tokens: 1000,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: imageBase64 } },
            { type: "text",  text: instruction }
          ]
        }]
      },
      {
        headers: {
          "Content-Type":      "application/json",
          "x-api-key":         process.env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01"
        }
      }
    );

    const caption = response.data.content?.[0]?.text?.trim() || "Check out this amazing photo! 📸";
    console.log("✅ Caption generated via Claude Vision");
    res.json({ caption });

  } catch (err) {
    const detail = err.response?.data || err.message;
    console.error("❌ Caption generation failed:", detail);
    res.status(500).json({ error: detail });
  }
});


/* ================================
   DEBUG — see exactly what the server has loaded
   Hit GET http://localhost:5000/debug to verify
================================ */

app.get("/debug", (req, res) => {
  const db = loadDB();
  const dbToken = db.instagram?.token;
  res.json({
    memory: {
      hasToken:    !!instagram.getLoadedToken?.(),
      accountId:   instagram.getLoadedAccountId?.() || "(check server logs)",
    },
    db: {
      tokenFirst20: dbToken ? dbToken.slice(0, 20) + "..." : "none",
      accountId:    db.instagram?.accountId || "not set",
      expiry:       db.instagram?.expiry
        ? new Date(db.instagram.expiry).toISOString()
        : "none",
      scheduledCount: db.scheduled?.length || 0
    }
  });
});


/* ================================
   PUBLISH NOW
   FIX: pass mediaType so Instagram can detect video reliably
================================ */

app.post("/publish", async (req, res) => {
  try {
    const { platforms, imageUrl, mediaUrl, captions, mediaType } = req.body;
    const url = mediaUrl || imageUrl;

    if (!url) return res.status(400).json({ error: "No media URL provided" });

    console.log("📤 Publish request:", { platforms, mediaType, url: url.slice(0, 60) });

    const results = {};

    for (const p of platforms) {
      if (p === "instagram") results.instagram = await instagram.publish(url, captions.instagram, mediaType);
      if (p === "facebook")  results.facebook  = await facebook.publish(url, captions.facebook, mediaType);
      if (p === "linkedin")  results.linkedin  = await linkedin.publish(url, captions.linkedin);
      if (p === "twitter")   results.twitter   = await twitter.publish(url, captions.twitter);
    }

    res.json({ success: true, results });

  } catch (err) {
    const detail = err.response?.data || err.message;
    console.error("❌ Publish failed:", detail);
    res.status(500).json({ error: detail });
  }
});


/* ================================
   SCHEDULE POST
================================ */

app.post("/schedule", async (req, res) => {
  const { runAt, data } = req.body;

  if (!runAt || !data) return res.status(400).json({ error: "runAt and data required" });
  if (runAt <= Date.now()) return res.status(400).json({ error: "runAt must be in the future" });

  const id = uuidv4();
  const db = loadDB();
  db.scheduled.push({ id, runAt, data, status: "pending" });
  saveDB(db);

  console.log(`📅 Scheduled post ${id} for ${new Date(runAt).toLocaleString()}`);
  res.json({ scheduled: true, id });
});


/* ================================
   GET SCHEDULED POSTS
   NEW: so the UI can show what's queued on the server
================================ */

app.get("/scheduled", (req, res) => {
  const db = loadDB();
  res.json({ scheduled: db.scheduled });
});


/* ================================
   CANCEL SCHEDULED POST
   NEW: so the UI can cancel server-side jobs
================================ */

app.delete("/scheduled/:id", (req, res) => {
  const db = loadDB();
  const before = db.scheduled.length;
  db.scheduled = db.scheduled.filter(p => p.id !== req.params.id);

  if (db.scheduled.length === before) {
    return res.status(404).json({ error: "Post not found" });
  }

  saveDB(db);
  console.log(`🗑  Cancelled scheduled post ${req.params.id}`);
  res.json({ cancelled: true });
});


/* ================================
   CRON — FIRE SCHEDULED POSTS (every minute)

   FIX 1: failed posts are now marked "failed" and kept in DB
           instead of being silently deleted.
   FIX 2: pass mediaType through so video detection works.
   FIX 3: posts that ran are marked "done" (easy to audit).
================================ */

cron.schedule("* * * * *", async () => {
  const now = Date.now();
  const db  = loadDB();
  let changed = false;

  for (const post of db.scheduled) {
    if (post.status !== "pending") continue;
    if (now < post.runAt) continue;

    const { platforms, imageUrl, mediaUrl, captions, mediaType } = post.data;
    const url = mediaUrl || imageUrl;

    console.log(`⏰ Firing scheduled post ${post.id}...`);

    try {
      for (const p of platforms) {
        if (p === "instagram") await instagram.publish(url, captions.instagram, mediaType);
        if (p === "facebook")  await facebook.publish(url, captions.facebook, mediaType);
        if (p === "linkedin")  await linkedin.publish(url, captions.linkedin);
        if (p === "twitter")   await twitter.publish(url, captions.twitter);
      }

      post.status     = "done";
      post.publishedAt = Date.now();
      console.log(`✅ Scheduled post ${post.id} published.`);

    } catch (err) {
      // FIX: don't silently delete — mark as failed with error message
      post.status  = "failed";
      post.error   = err.message;
      post.failedAt = Date.now();
      console.error(`❌ Scheduled post ${post.id} failed:`, err.message);
    }

    changed = true;
  }

  // Clean up done/failed posts older than 24h to keep db.json tidy
  db.scheduled = db.scheduled.filter(p => {
    if (p.status === "pending") return true;
    const finishedAt = p.publishedAt || p.failedAt || 0;
    return Date.now() - finishedAt < 24 * 60 * 60 * 1000;
  });

  if (changed) saveDB(db);
});


/* ================================
   CRON — REFRESH INSTAGRAM TOKEN (daily at 3am)
================================ */

cron.schedule("0 3 * * *", async () => {
  console.log("🔄 Checking Instagram token...");
  try {
    await instagram.refreshLongLivedToken();
    console.log("✅ Instagram token refreshed");
  } catch (err) {
    console.error("⚠️  Token refresh skipped:", err.message);
  }
});


/* ================================
   INIT
================================ */

instagram.loadStoredToken();

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));