const axios = require("axios");

const TOKEN = "AQU_s5_GH9uJIn207rS2WTc77JDboLNmBgzOvDGJiq3YiKY1n5MxnTeHID03udgeVVLDwxC19jMRs0P-pwj0zTbZLK2_y6DV_5jgi6XgXn_SfYpyuQHH51xkLlmyuAKz4Ubb0wK-oK0B_CPfLzyjq1hpaNSgdoAQx4ji2xJGvlO0qQjQKhNk2Fr9wUtuCIFi3fm_dtDXYR8dEGP7ShlluVWUzRaae8g7-Cad3BbhHoVf6vG5RK93bN9LUczusWxxh-m65oRR2ucfMd2WGWbLCpE9mMOFOVe1nSD1oYjtrZzMWC6tohpdxJgxGlcF8V1rnYu28GOrB_N0U6Sn4vigC10NcoNgHA";

async function getProfile() {
  try {
    // Try userinfo endpoint (works with openid scope)
    const res = await axios.get("https://api.linkedin.com/v2/userinfo", {
      headers: { Authorization: `Bearer ${TOKEN}` }
    });
    console.log("✅ Profile:", JSON.stringify(res.data, null, 2));
    console.log("\n✅ Your Author URN: urn:li:person:" + res.data.sub);
  } catch (err) {
    console.error("❌ Error:", JSON.stringify(err.response?.data || err.message, null, 2));
  }
}

getProfile();