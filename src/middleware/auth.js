const jwt = require("jsonwebtoken");

const JWT_SECRET = process.env.JWT_SECRET || "avni_hospital_dev_secret";

function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ success: false, error: "Unauthorized: Token missing" });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    return next();
  } catch {
    return res.status(401).json({ success: false, error: "Unauthorized: Invalid or expired token" });
  }
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    if (req.user.is_superadmin === true || (req.user.role || "").toLowerCase() === "admin") {
      return next();
    }
    const perms = Array.isArray(req.user.permissions) ? req.user.permissions : [];
    if (perms.includes(permission)) {
      return next();
    }
    return res.status(403).json({ success: false, error: `Forbidden: Missing permission (${permission})` });
  };
}

module.exports = { requireAdmin, requirePermission, JWT_SECRET };
