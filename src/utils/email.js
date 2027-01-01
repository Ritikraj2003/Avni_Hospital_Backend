const nodemailer = require("nodemailer");

function createTransporter() {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    return null;
  }
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
    tls: { rejectUnauthorized: false },
  });
}

async function sendAppointmentEmail(appointment) {
  const transporter = createTransporter();
  if (!transporter) return null;

  const { name, phone, email, dept, doctor, date, time, message } = appointment;

  const adminMailOptions = {
    from: `"Avni Hospital Booking" <${process.env.EMAIL_USER}>`,
    to: "avnihospital26@gmail.com",
    subject: `New Appointment Booking - ${name}`,
    html: `
      <div style="font-family:sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
        <div style="background:#09347A;color:#fff;padding:20px;text-align:center;">
          <h2 style="margin:0;">New Appointment</h2>
          <p style="margin:4px 0 0;opacity:0.9;">Avni Hospital Booking System</p>
        </div>
        <div style="padding:20px;background:#fff;">
          <p><strong>Patient:</strong> ${name}</p>
          <p><strong>Phone:</strong> ${phone}</p>
          <p><strong>Email:</strong> ${email || "Not Provided"}</p>
          <p><strong>Department:</strong> ${dept}</p>
          <p><strong>Doctor:</strong> ${doctor}</p>
          <p><strong>Date:</strong> ${date}</p>
          <p><strong>Time:</strong> ${time}</p>
          <p><strong>Message:</strong> ${message || "No Message"}</p>
        </div>
      </div>
    `,
  };

  const info = await transporter.sendMail(adminMailOptions);

  if (email && email.trim() !== "") {
    await transporter.sendMail({
      from: `"Avni Hospital" <${process.env.EMAIL_USER}>`,
      to: email.trim(),
      subject: "Appointment Confirmed - Avni Hospital",
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
          <div style="background:#09347A;color:#fff;padding:20px;text-align:center;">
            <h2 style="margin:0;">Booking Confirmed!</h2>
            <p style="margin:4px 0 0;opacity:0.9;">Avni Hospital, Patna</p>
          </div>
          <div style="padding:20px;background:#fff;">
            <p>Dear <strong>${name}</strong>,</p>
            <p>Your appointment with <strong>${doctor}</strong> (${dept}) on <strong>${date}</strong> at <strong>${time}</strong> is scheduled.</p>
            <p>Please arrive 15 minutes early with your ID and previous medical records.</p>
          </div>
        </div>
      `,
    });
  }

  return info;
}

async function sendUserWelcomeEmail({ name, email, password, roleName, isSuperadmin }) {
  const transporter = createTransporter();
  if (!transporter || !email) return null;

  const loginUrl = `${process.env.FRONTEND_URL || "http://localhost:4200"}/admin`;
  const roleLabel = isSuperadmin ? `${roleName || "Admin"} (Superadmin)` : roleName || "Staff";

  return transporter.sendMail({
    from: `"Avni Hospital Admin Portal" <${process.env.EMAIL_USER}>`,
    to: email.trim(),
    subject: "Your Avni Hospital Admin Portal Account is Ready",
    html: `
      <div style="font-family:sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
        <div style="background:#09347A;color:#fff;padding:24px;text-align:center;">
          <h2 style="margin:0;">Welcome to Avni Hospital</h2>
          <p style="margin:6px 0 0;opacity:0.9;">Admin &amp; Staff Portal Access</p>
        </div>
        <div style="padding:24px;background:#ffffff;color:#1e293b;line-height:1.6;">
          <p>Hello <strong>${name}</strong>,</p>
          <p>Your account has been created on the <strong>Avni Hospital Admin Portal</strong>. You can sign in using the credentials below:</p>
          <div style="background:#f8fafc;border-left:4px solid #09347A;padding:14px 16px;border-radius:6px;margin:16px 0;">
            <div><strong>Login URL:</strong> <a href="${loginUrl}">${loginUrl}</a></div>
            <div><strong>Email:</strong> ${email}</div>
            <div><strong>Password:</strong> ${password}</div>
            <div><strong>Assigned Role:</strong> ${roleLabel}</div>
          </div>
          <p style="font-size:13px;color:#64748b;">Please keep your login credentials confidential.</p>
        </div>
      </div>
    `,
  });
}

module.exports = { sendAppointmentEmail, sendUserWelcomeEmail };
