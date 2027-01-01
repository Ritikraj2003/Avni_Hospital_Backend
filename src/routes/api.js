const express = require("express");
const { login } = require("../controllers/authController");
const {
  listAppointments,
  createAppointment,
  updateAppointmentStatus,
  deleteAppointment,
} = require("../controllers/appointmentController");
const { listInquiries, createInquiry, deleteInquiry } = require("../controllers/inquiryController");
const { listReviews, listAllReviewsAdmin, createManualReview, togglePublishReview, triggerReviewSync, getOAuthUrl, handleOAuthCallback } = require("../controllers/reviewsController");
const {
  listPermissions,
  createPermission,
  listRoles,
  createRole,
  updateRole,
  deleteRole,
  listUsers,
  createUser,
  updateUser,
  deleteUser,
} = require("../controllers/userRoleController");
const { requireAdmin, requirePermission } = require("../middleware/auth");

const router = express.Router();

// Health check
router.get("/health", (req, res) => {
  res.json({ success: true, status: "ok", timestamp: new Date().toISOString() });
});

// Auth
router.post("/login", login);
router.post("/auth/login", login);

// Appointments (public create, admin read/update/delete)
router.post("/appointment", createAppointment);
router.post("/appointments", createAppointment);
router.get("/appointment", requireAdmin, listAppointments);
router.get("/appointments", requireAdmin, listAppointments);
router.patch("/appointments/:id", requireAdmin, updateAppointmentStatus);
router.delete("/appointment/:id", requireAdmin, deleteAppointment);
router.delete("/appointments/:id", requireAdmin, deleteAppointment);

// Inquiries (public create, admin read/delete)
router.post("/inquiry", createInquiry);
router.post("/inquiries", createInquiry);
router.get("/inquiry", requireAdmin, listInquiries);
router.get("/inquiries", requireAdmin, listInquiries);
router.delete("/inquiry/:id", requireAdmin, deleteInquiry);
router.delete("/inquiries/:id", requireAdmin, deleteInquiry);

// Google Business Profile Reviews (public cached read, admin paginated list/create/publish/sync & OAuth connect)
router.get("/reviews", listReviews);
router.get("/reviews/admin", requireAdmin, listAllReviewsAdmin);
router.post("/reviews", requireAdmin, createManualReview);
router.patch("/reviews/:reviewId/publish", requireAdmin, togglePublishReview);
router.post("/reviews/sync", requireAdmin, triggerReviewSync);
router.get("/reviews/oauth/url", requireAdmin, getOAuthUrl);
router.get("/reviews/oauth/callback", handleOAuthCallback);

// Users & Dynamic Roles/Permissions Management
router.get("/permissions", requireAdmin, listPermissions);
router.post("/permissions", requireAdmin, requirePermission("roles.manage"), createPermission);

router.get("/roles", requireAdmin, listRoles);
router.post("/roles", requireAdmin, requirePermission("roles.manage"), createRole);
router.put("/roles/:id", requireAdmin, requirePermission("roles.manage"), updateRole);
router.delete("/roles/:id", requireAdmin, requirePermission("roles.manage"), deleteRole);

router.get("/users", requireAdmin, requirePermission("users.view"), listUsers);
router.post("/users", requireAdmin, requirePermission("users.manage"), createUser);
router.put("/users/:id", requireAdmin, requirePermission("users.manage"), updateUser);
router.delete("/users/:id", requireAdmin, requirePermission("users.manage"), deleteUser);

module.exports = router;

