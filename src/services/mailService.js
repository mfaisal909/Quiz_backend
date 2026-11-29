import nodemailer from 'nodemailer';
import ApiError from '../utils/ApiError.js';

export function assertMailConfigured() {
  if (!process.env.SMTP_HOST) {
    throw new ApiError(503, 'Email service is not configured. Please try again later.');
  }
}

export async function sendPasswordResetOtpEmail({ email, otp, expiresInMinutes }) {
  assertMailConfigured();

  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
  const auth = process.env.SMTP_USER
    ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' }
    : undefined;
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth
  });

  try {
    await transport.sendMail({
      from: process.env.MAIL_FROM || 'SmartQuiz <no-reply@localhost>',
      to: email,
      subject: 'Your SmartQuiz password reset code',
      text: `Your SmartQuiz password reset code is ${otp}. It expires in ${expiresInMinutes} minutes and can only be used once.\n\nIf you did not request this, you can ignore this email.`,
      html: `<p>Your SmartQuiz password reset code is <strong>${otp}</strong>.</p><p>It expires in ${expiresInMinutes} minutes and can only be used once.</p><p>If you did not request this, you can ignore this email.</p>`
    });
  } catch (error) {
    console.error('[password-reset] Email delivery failed:', error.message);
    throw new ApiError(503, 'Unable to send password reset email. Please try again later.');
  }
}
