import dotenv from "dotenv";
import { randomInt } from "node:crypto";
import { Resend } from "resend";
import { getOTPEmailTemplate } from "../emailTemplates/template.OTP.js";
import { pool } from "../db/connection.js";
dotenv.config();

export const sendOTPEmail = async (to, otp) => {
  // Mantener el alias temporal por si el entorno local usa el nombre anterior.
  const apiKey = process.env.RESEND_API_KEY || process.env.API_KEY_RESEND;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey) throw new Error("Falta configurar RESEND_API_KEY");
  if (!from) throw new Error("Falta configurar RESEND_FROM_EMAIL");

  const { subject, html } = getOTPEmailTemplate(otp);
  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.send({
    from,
    to,
    subject,
    html,
  });

  if (error) {
    throw new Error(`Resend: ${error.message}`);
  }

  return data;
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
    console.error("Error enviando OTP:", error);
    return res.status(500).json({
      message: "Error enviando OTP",
      ...(process.env.NODE_ENV !== "production" && { detail: error.message }),
    });
  }
};