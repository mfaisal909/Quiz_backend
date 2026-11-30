import nodemailer from 'nodemailer';

let transporter;

function getTransporter() {
  if (transporter !== undefined) return transporter;

  const useGmail = process.env.EMAIL_USER && process.env.EMAIL_PASS;

  if (useGmail) {
    // Gmail SMTP configuration
    transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
      }
    });
  } else {
    const host = process.env.SMTP_HOST;
    if (!host) {
      transporter = null;
      return transporter;
    }

    const port = Number(process.env.SMTP_PORT) || 587;
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true' || port === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined
    });
  }

  return transporter;
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return entities[character];
  });
}

export async function sendPasswordResetOtp({ to, name, otp, expiresMinutes }) {
  const mailer = getTransporter();
  const displayName = name || 'there';
  const subject = 'Your SmartQuiz password reset code';
  const text = [
    `Hello ${displayName},`,
    '',
    `Your SmartQuiz verification code is ${otp}.`,
    `This code expires in ${expiresMinutes} minutes and can only be used once.`,
    '',
    'If you did not request a password reset, you can safely ignore this email.'
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; background: #f6f7fb; padding: 32px;">
      <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border: 1px solid #d5d9e8; border-radius: 16px; padding: 32px;">
        <p style="margin: 0 0 16px; font-size: 14px; color: #545d81;">Hello ${escapeHtml(displayName)},</p>
        <p style="margin: 0 0 20px; font-size: 15px; color: #0f172a;">Use the verification code below to reset your SmartQuiz password.</p>
        <p style="margin: 0 0 20px; font-size: 34px; letter-spacing: 8px; font-weight: 700; color: #1d3af5;">${otp}</p>
        <p style="margin: 0 0 20px; font-size: 14px; color: #545d81;">This code expires in ${expiresMinutes} minutes and can only be used once.</p>
        <p style="margin: 0; font-size: 13px; color: #69749c;">If you did not request a password reset, you can safely ignore this email.</p>
      </div>
    </div>
  `;

  if (!mailer) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SMTP is not configured. Set SMTP_HOST and related environment variables.');
    }
    console.log(
      `[email:development] Password reset OTP for ${to}: ${otp} (expires in ${expiresMinutes} minutes)`
    );
    return { development: true };
  }

  await mailer.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'SmartQuiz <no-reply@smartquiz.local>',
    to,
    subject,
    text,
    html
  });

  return { development: false };
}
