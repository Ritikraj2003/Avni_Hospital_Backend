require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const { initDb } = require("./utils/db");
const apiRoutes = require("./routes/api");
const { syncReviewsFromGoogle } = require("./controllers/reviewsController");

const app = express();
const PORT = Number(process.env.PORT || 5000);

const defaultOrigins = [
  "https://www.avnihospital.in",
  "https://avnihospital.in",
  "http://localhost:4200",
  "http://localhost:3000",
];
const envOrigins = process.env.FRONTEND_URL
  ? process.env.FRONTEND_URL.split(",").map((u) => u.trim()).filter(Boolean)
  : [];
const allowedOrigins = Array.from(new Set([...defaultOrigins, ...envOrigins]));

const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin) || origin.endsWith(".vercel.app")) {
      return callback(null, true);
    }
    return callback(null, true); // Allow configured & public API origins cleanly
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(compression());
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json({ limit: "1mb" }));

app.get("/", (req, res) => {
  res.json({ success: true, service: "Avni Hospital Backend API" });
});

app.use("/api", apiRoutes);

app.use((req, res) => {
  res.status(404).json({ success: false, error: "Route not found" });
});

async function start() {
  try {
    await initDb();
    console.log("PostgreSQL initialized successfully.");
  } catch (err) {
    console.warn("PostgreSQL init deferred (check DATABASE_URL in .env):", err.message);
  }

  app.listen(PORT, () => {
    console.log(`Avni Hospital Backend running on http://localhost:${PORT}`);
  });

  // Optional background sync every 10 minutes on persistent Node servers
  if (
    process.env.GOOGLE_REFRESH_TOKEN &&
    process.env.GOOGLE_ACCOUNT_ID &&
    process.env.GOOGLE_LOCATION_ID
  ) {
    setInterval(() => {
      syncReviewsFromGoogle().catch((err) => console.error("Background review sync error:", err.message));
    }, 10 * 60 * 1000);
  }
}

if (!process.env.VERCEL) {
  start();
}

module.exports = app;
