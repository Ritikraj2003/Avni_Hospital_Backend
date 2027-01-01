const fs = require("fs");
const path = require("path");
const { query } = require("../utils/db");
const cache = require("../utils/cache");

const CACHE_KEY = "reviews:all";
const STAR_MAP = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const ENV_PATH = path.resolve(__dirname, "../../.env");

function upsertEnvVars(updates) {
  let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8") : "";
  for (const [key, val] of Object.entries(updates)) {
    if (!val) continue;
    process.env[key] = val;
    const regex = new RegExp(`^${key}=.*$`, "m");
    if (regex.test(content)) {
      content = content.replace(regex, `${key}=${val}`);
    } else {
      content += `\n${key}=${val}`;
    }
  }
  fs.writeFileSync(ENV_PATH, content, "utf8");
}

function getRedirectUri() {
  const port = process.env.PORT || 5000;
  return process.env.GOOGLE_REDIRECT_URI || `http://localhost:${port}/api/reviews/oauth/callback`;
}

async function discoverAccountAndLocation(accessToken) {
  const accRes = await fetch("https://mybusinessaccountmanagement.googleapis.com/v1/accounts", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const accData = await accRes.json();
  if (!accRes.ok || !accData.accounts?.length) {
    throw new Error(accData.error?.message || "No Google Business Profile accounts found.");
  }

  const accountName = accData.accounts[0].name; // e.g. accounts/12345
  const accountId = accountName.replace("accounts/", "");

  const locRes = await fetch(
    `https://mybusinessbusinessinformation.googleapis.com/v1/accounts/${accountId}/locations?readMask=name,title`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const locData = await locRes.json();
  if (!locRes.ok || !locData.locations?.length) {
    throw new Error(locData.error?.message || "No locations found under this Google Business Profile.");
  }

  const avniLoc =
    locData.locations.find((l) => (l.title || "").toLowerCase().includes("avni")) || locData.locations[0];
  const locationId = avniLoc.name.replace("locations/", "");

  return { accountId, locationId };
}

async function getGoogleAccessToken() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || GOOGLE_CLIENT_SECRET.startsWith("your_")) {
    throw new Error("Please set GOOGLE_CLIENT_SECRET in backend/.env first.");
  }
  if (!GOOGLE_REFRESH_TOKEN || GOOGLE_REFRESH_TOKEN.startsWith("your_")) {
    throw new Error("Google account not connected yet. Click 'Connect Google Account' first.");
  }

  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    client_secret: GOOGLE_CLIENT_SECRET,
    refresh_token: GOOGLE_REFRESH_TOKEN,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "Failed to refresh Google access token");
  }
  return data.access_token;
}

async function syncReviewsFromGoogle() {
  const accessToken = await getGoogleAccessToken();
  let { GOOGLE_ACCOUNT_ID, GOOGLE_LOCATION_ID } = process.env;

  if (
    !GOOGLE_ACCOUNT_ID ||
    GOOGLE_ACCOUNT_ID.startsWith("your_") ||
    !GOOGLE_LOCATION_ID ||
    GOOGLE_LOCATION_ID.startsWith("your_")
  ) {
    const discovered = await discoverAccountAndLocation(accessToken);
    GOOGLE_ACCOUNT_ID = discovered.accountId;
    GOOGLE_LOCATION_ID = discovered.locationId;
    upsertEnvVars({
      GOOGLE_ACCOUNT_ID,
      GOOGLE_LOCATION_ID,
    });
  }

  const url = `https://mybusiness.googleapis.com/v4/accounts/${GOOGLE_ACCOUNT_ID}/locations/${GOOGLE_LOCATION_ID}/reviews?pageSize=50&orderBy=updateTime%20desc`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error?.message || `Google API returned ${res.status}`);
  }

  const reviews = data.reviews || [];
  for (const r of reviews) {
    const ratingNum = STAR_MAP[r.starRating] || 5;
    await query(
      `INSERT INTO google_reviews
        (review_id, reviewer_name, reviewer_photo, star_rating, rating_num, comment, reply_comment, create_time, update_time, synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
       ON CONFLICT (review_id) DO UPDATE SET
         reviewer_name = EXCLUDED.reviewer_name,
         reviewer_photo = EXCLUDED.reviewer_photo,
         star_rating = EXCLUDED.star_rating,
         rating_num = EXCLUDED.rating_num,
         comment = EXCLUDED.comment,
         reply_comment = EXCLUDED.reply_comment,
         update_time = EXCLUDED.update_time,
         synced_at = NOW()`,
      [
        r.reviewId,
        r.reviewer?.displayName || "Google User",
        r.reviewer?.profilePhotoUrl || "",
        r.starRating || "FIVE",
        ratingNum,
        r.comment || "",
        r.reviewReply?.comment || "",
        r.createTime || new Date().toISOString(),
        r.updateTime || new Date().toISOString(),
      ]
    );
  }

  cache.del(CACHE_KEY);
  return {
    syncedCount: reviews.length,
    averageRating: data.averageRating || 4.9,
    totalReviewCount: data.totalReviewCount || reviews.length,
  };
}

function getOAuthUrl(req, res) {
  const { GOOGLE_CLIENT_ID } = process.env;
  if (!GOOGLE_CLIENT_ID) {
    return res.status(400).json({ success: false, error: "GOOGLE_CLIENT_ID missing in .env" });
  }
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: getRedirectUri(),
    response_type: "code",
    scope: "https://www.googleapis.com/auth/business.manage",
    access_type: "offline",
    prompt: "consent",
  });
  return res.json({
    success: true,
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    redirectUri: getRedirectUri(),
  });
}

async function handleOAuthCallback(req, res) {
  const { code, error } = req.query;
  if (error || !code) {
    return res.status(400).send(`<h3>Google OAuth Failed</h3><p>${error || "Missing authorization code"}</p>`);
  }

  try {
    const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || GOOGLE_CLIENT_SECRET.startsWith("your_")) {
      return res.status(400).send("<h3>Missing GOOGLE_CLIENT_SECRET in backend/.env</h3>");
    }

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: getRedirectUri(),
        grant_type: "authorization_code",
      }).toString(),
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || "Token exchange failed");
    }

    const discovered = await discoverAccountAndLocation(tokenData.access_token);
    upsertEnvVars({
      GOOGLE_REFRESH_TOKEN: tokenData.refresh_token || process.env.GOOGLE_REFRESH_TOKEN,
      GOOGLE_ACCOUNT_ID: discovered.accountId,
      GOOGLE_LOCATION_ID: discovered.locationId,
    });

    const summary = await syncReviewsFromGoogle();
    const frontendUrl = process.env.FRONTEND_URL || "http://localhost:4200";
    return res.send(`
      <div style="font-family:sans-serif;max-width:480px;margin:60px auto;padding:28px;border:1px solid #e2e8f0;border-radius:14px;text-align:center;">
        <h2 style="color:#09347A;">Google Reviews Connected &amp; Synced!</h2>
        <p>Synced <strong>${summary.syncedCount}</strong> reviews for Avni Hospital.</p>
        <a href="${frontendUrl}/admin" style="display:inline-block;margin-top:12px;padding:10px 20px;background:#09347A;color:#fff;border-radius:8px;text-decoration:none;font-weight:bold;">
          Return to Admin Portal
        </a>
      </div>
    `);
  } catch (err) {
    console.error("OAuth Callback Error:", err);
    return res.status(500).send(`<h3>OAuth Error</h3><p>${err.message}</p>`);
  }
}

async function listReviews(req, res) {
  try {
    const cached = cache.get(CACHE_KEY);
    if (cached) {
      return res.json({ success: true, cached: true, ...cached });
    }

    const result = await query(
      "SELECT * FROM google_reviews WHERE is_publish = true ORDER BY create_time DESC LIMIT 50"
    );
    const rows = result.rows;
    const total = rows.length;
    const averageRating = total
      ? Number((rows.reduce((sum, r) => sum + Number(r.rating_num || 5), 0) / total).toFixed(1))
      : 4.9;

    const payload = { reviews: rows, totalReviewCount: total, averageRating };
    cache.set(CACHE_KEY, payload, 120000);
    return res.json({ success: true, cached: false, ...payload });
  } catch (err) {
    console.error("List Reviews Error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch reviews." });
  }
}

async function listAllReviewsAdmin(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = (page - 1) * limit;
    const search = (req.query.search || "").trim();
    const publish = (req.query.publish || "all").toLowerCase();

    const conditions = [];
    const params = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(reviewer_name ILIKE $${params.length} OR comment ILIKE $${params.length})`);
    }
    if (publish === "published") {
      conditions.push("is_publish = true");
    } else if (publish === "hidden") {
      conditions.push("is_publish = false");
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const countResult = await query(`SELECT COUNT(*)::int AS total FROM google_reviews ${whereClause}`, params);
    const total = countResult.rows[0]?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const dataParams = [...params, limit, offset];
    const result = await query(
      `SELECT * FROM google_reviews ${whereClause} ORDER BY create_time DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      dataParams
    );

    return res.json({
      success: true,
      reviews: result.rows,
      total,
      page,
      limit,
      totalPages,
      totalReviewCount: total,
    });
  } catch (err) {
    console.error("List Admin Reviews Error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch admin reviews." });
  }
}

async function createManualReview(req, res) {
  const { reviewer_name, rating_num, comment, reviewer_photo, is_publish } = req.body || {};
  if (!reviewer_name || !reviewer_name.trim()) {
    return res.status(400).json({ success: false, error: "Reviewer name is required." });
  }

  const rating = Math.min(5, Math.max(1, parseInt(rating_num, 10) || 5));
  const starMapRev = { 1: "ONE", 2: "TWO", 3: "THREE", 4: "FOUR", 5: "FIVE" };
  const reviewId = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  try {
    const result = await query(
      `INSERT INTO google_reviews
        (review_id, reviewer_name, reviewer_photo, star_rating, rating_num, comment, reply_comment, create_time, update_time, is_publish, synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, '', NOW(), NOW(), $7, NOW())
       RETURNING *`,
      [
        reviewId,
        reviewer_name.trim(),
        (reviewer_photo || "").trim(),
        starMapRev[rating] || "FIVE",
        rating,
        (comment || "").trim(),
        is_publish !== false,
      ]
    );
    cache.del(CACHE_KEY);
    return res.status(201).json({ success: true, review: result.rows[0] });
  } catch (err) {
    console.error("Create Manual Review Error:", err);
    return res.status(500).json({ success: false, error: "Failed to create feedback." });
  }
}

async function togglePublishReview(req, res) {
  const { reviewId } = req.params;
  const { is_publish } = req.body || {};

  if (!reviewId || typeof is_publish !== "boolean") {
    return res.status(400).json({ success: false, error: "reviewId and boolean is_publish are required." });
  }

  try {
    const result = await query(
      "UPDATE google_reviews SET is_publish = $1 WHERE review_id = $2 RETURNING *",
      [is_publish, reviewId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Review not found." });
    }
    cache.del(CACHE_KEY);
    return res.json({ success: true, review: result.rows[0] });
  } catch (err) {
    console.error("Toggle Publish Review Error:", err);
    return res.status(500).json({ success: false, error: "Failed to update review publish status." });
  }
}

async function triggerReviewSync(req, res) {
  try {
    const summary = await syncReviewsFromGoogle();
    return res.json({ success: true, message: "Google reviews synced successfully!", ...summary });
  } catch (err) {
    console.error("Sync Reviews Error:", err.message);
    return res.status(400).json({ success: false, error: err.message });
  }
}

module.exports = {
  listReviews,
  listAllReviewsAdmin,
  createManualReview,
  togglePublishReview,
  triggerReviewSync,
  syncReviewsFromGoogle,
  getOAuthUrl,
  handleOAuthCallback,
};
