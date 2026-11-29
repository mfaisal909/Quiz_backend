import nodemailer from 'nodemailer';

let transporter;

function getTransporter() {
  if (transporter) return transporter;

  const host = process.env.SMTP_HOST;
  if (!host) {
    throw new Error('SMTP_HOST is not configured.');
  }

  const port = Number(process.env.SMTP_PORT || 587);
  const config = {
    host,
    port,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000
  };

  if (process.env.SMTP_USER) {
    config.auth = {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASSWORD || ''
    };
  }

  transporter = nodemailer.createTransport(config);
  return transporter;
}

export async function sendPasswordResetOtp(email, otp) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  if (!from) {
    throw new Error('MAIL_FROM or SMTP_USER is not configured.');
  }

  await getTransporter().sendMail({
    from,
    to: email,
    subject: 'Your SmartQuiz password reset code',
    text: [
      'We received a request to reset your SmartQuiz password.',
      '',
      `Your one-time code is ${otp}.`,
      'This code expires in 5 minutes and can only be used once.',
      '',
      'If you did not request this change, you can ignore this email.'
    ].join('\n'),
    html: `
      <div style="font-family:Arial,sans-serif;line-height:1.6;color:#1f2937">
        <h2 style="margin:0 0 12px;font-size:20px">Reset your SmartQuiz password</h2>
        <p>We received a request to reset your password. Use the code below to continue.</p>
        <p style="margin:20px 0;font-size:28px;font-weight:700;letter-spacing:6px">${otp}</p>
        <p>This code expires in 5 minutes and can only be used once.</p>
        <p>If you did not request this change, you can ignore this email.</p>
      </div>
    `
  });
}
