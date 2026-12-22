import nodemailer from "nodemailer";
import dotenv from "dotenv";
import { randomInt } from "node:crypto";
import { getOTPEmailTemplate } from "../emailTemplates/template.OTP.js";
import { pool } from "../db/connection.js";
dotenv.config();


const transporter = nodemailer.createTransport({
  host: "smtp.gmail.com",
  port: 465,          // TLS
  secure: true,       // true para TLS
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 10_000,
});

export const sendOTPEmail = async (to, otp) => {
  const { subject, html } = getOTPEmailTemplate(otp);

  await transporter.sendMail({
    from: `"AgroHuracán" <${process.env.EMAIL_USER}>`,
    to,
    subject,
    html,
  });
};

export const sendOTPController = async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const purpose = req.body.purpose;

  if (!email || !["register", "password_reset"].includes(purpose)) {
    return res.status(400).json({
      message: "Email y propósito válido son obligatorios",
    });
  }

  const otp = randomInt(100000, 1000000).toString();

  try {
    if (purpose === "register") {
      const [users] = await pool.query(
        "SELECT id FROM users WHERE email = ? LIMIT 1",
        [email]
      );
      if (users.length > 0) {
        return res.status(409).json({ message: "No se pudo procesar la solicitud" });
      }
    }

    await pool.query("DELETE FROM otps WHERE email = ? AND purpose = ?", [email, purpose]);
    await pool.query(
      `INSERT INTO otps (email, purpose, otp, expires_at)
       VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))`,
      [email, purpose, otp]
    );

    try {
      await sendOTPEmail(email, otp);
    } catch (error) {
      await pool.query("DELETE FROM otps WHERE email = ? AND purpose = ?", [email, purpose]);
      throw error;
    }

    return res.json({
      message: "Si el email es válido, recibirás un código",
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      message: "Error enviando OTP",
    });
  }
};