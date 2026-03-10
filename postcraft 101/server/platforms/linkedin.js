const axios = require("axios");
const fs    = require("fs");
require("dotenv").config();

const DB_FILE = "./db.json";

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ scheduled: [] }));
  }
  return JSON.parse(fs.readFileSync(DB_FILE));
}

function getCredentials() {
  const db = loadDB();
  return {
    token: db.linkedin?.token  || process.env.LINKEDIN_ACCESS_TOKEN || null,
    urn:   db.linkedin?.urn    || process.env.LINKEDIN_AUTHOR_URN   || null
  };
}

function saveCredentials(token, urn) {
  const db = loadDB();
  db.linkedin = { token, urn };
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  console.log(`✅ LinkedIn credentials saved. URN: ${urn}`);
}

exports.publish = async (mediaUrl, caption) => {
  const { token, urn } = getCredentials();

  if (!token) throw new Error("LinkedIn Access Token not set — add it in the config panel");
  if (!urn)   throw new Error("LinkedIn Author URN not set — add it in the config panel");

  console.log(`📤 [LinkedIn] Publishing for ${urn}`);

  const headers = {
    Authorization:               `Bearer ${token}`,
    "Content-Type":              "application/json",
    "X-Restli-Protocol-Version": "2.0.0"
  };

  // If no media URL, post text-only
  if (!mediaUrl) {
    await axios.post(
      "https://api.linkedin.com/v2/ugcPosts",
      {
        author: urn,
        lifecycleState: "PUBLISHED",
        specificContent: {
          "com.linkedin.ugc.ShareContent": {
            shareCommentary:   { text: caption },
            shareMediaCategory: "NONE"
          }
        },
        visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" }
      },
      { headers }
    );
    console.log("🎉 [LinkedIn] Text post published!");
    return;
  }

  // Step 1: Register image upload
  const registerRes = await axios.post(
    "https://api.linkedin.com/v2/assets?action=registerUpload",
    {
      registerUploadRequest: {
        recipes: ["urn:li:digitalmediaRecipe:feedshare-image"],
        owner: urn,
        serviceRelationships: [{
          relationshipType: "OWNER",
          identifier: "urn:li:userGeneratedContent"
        }]
      }
    },
    { headers }
  );

  const uploadUrl = registerRes.data.value.uploadMechanism[
    "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"
  ].uploadUrl;
  const asset = registerRes.data.value.asset;

  // Step 2: Download image and upload to LinkedIn
  const imageRes = await axios.get(mediaUrl, { responseType: "arraybuffer" });
  await axios.put(uploadUrl, imageRes.data, {
    headers: {
      Authorization:  `Bearer ${token}`,
      "Content-Type": "image/jpeg"
    }
  });

  // Step 3: Create post with uploaded image
  await axios.post(
    "https://api.linkedin.com/v2/ugcPosts",
    {
      author: urn,
      lifecycleState: "PUBLISHED",
      specificContent: {
        "com.linkedin.ugc.ShareContent": {
          shareCommentary:   { text: caption },
          shareMediaCategory: "IMAGE",
          media: [{
            status:      "READY",
            description: { text: caption },
            media:       asset,
            title:       { text: "PostCraft AI" }
          }]
        }
      },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" }
    },
    { headers }
  );

  console.log("🎉 [LinkedIn] Photo post published!");
};

exports.saveCredentials = saveCredentials;
exports.getCredentials  = getCredentials;