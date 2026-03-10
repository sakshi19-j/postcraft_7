const axios    = require("axios");
const fs       = require("fs");
require("dotenv").config();

const DB_FILE   = "./db.json";
const GRAPH_URL = "https://graph.facebook.com/v19.0";

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ scheduled: [] }));
  }
  return JSON.parse(fs.readFileSync(DB_FILE));
}

function getCredentials() {
  const db = loadDB();
  return {
    token:  db.facebook?.token  || process.env.FACEBOOK_PAGE_TOKEN || null,
    pageId: db.facebook?.pageId || process.env.FACEBOOK_PAGE_ID    || null
  };
}

function saveCredentials(token, pageId) {
  const db = loadDB();
  db.facebook = { token, pageId };
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  console.log(`✅ Facebook credentials saved. Page ID: ${pageId}`);
}

async function publish(mediaUrl, caption, mediaType = null) {
  const { token, pageId } = getCredentials();

  if (!token)    throw new Error("Facebook Page Token not set — add it in the config panel");
  if (!pageId)   throw new Error("Facebook Page ID not set — add it in the config panel");
  if (!mediaUrl) throw new Error("Media URL is missing");

  const isVideo = mediaType === "video" ||
    (!mediaType && /\.mp4|\.mov|\.webm/.test(mediaUrl.toLowerCase().split("?")[0]));

  console.log(`📤 [Facebook] Publishing to Page ${pageId} as ${isVideo ? "VIDEO" : "PHOTO"}`);

  try {
    if (isVideo) {
      // Video via /videos endpoint
      const res = await axios.post(`${GRAPH_URL}/${pageId}/videos`, null, {
        params: { file_url: mediaUrl, description: caption, access_token: token }
      });
      const postId = res.data.id || res.data.post_id;
      console.log(`🎉 [Facebook] Video published! Post ID: ${postId}`);
      return { id: postId };

    } else {
      // Image via /feed with link — works in Development mode without publish_actions
      const res = await axios.post(`${GRAPH_URL}/${pageId}/feed`, null, {
        params: {
          message:      caption,
          link:         mediaUrl,
          access_token: token
        }
      });
      const postId = res.data.id;
      console.log(`🎉 [Facebook] Post published! Post ID: ${postId}`);
      return { id: postId };
    }

  } catch (err) {
    const fbError = err.response?.data?.error;
    console.error("❌ [Facebook] Publish error:", JSON.stringify(fbError || err.message, null, 2));
    throw new Error(fbError?.message || err.message);
  }
}

exports.publish         = publish;
exports.saveCredentials = saveCredentials;
exports.getCredentials  = getCredentials;