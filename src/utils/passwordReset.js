import crypto from 'crypto';

const TOKEN_BYTES = 32;
const OTP_LENGTH = 6;
const OTP_RANGE = 10 ** OTP_LENGTH;

function resetSecret() {
  return process.env.PASSWORD_RESET_SECRET || process.env.JWT_SECRET || 'smartquiz-reset-secret';
}

export function generateToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString('hex');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateOtp() {
  return crypto.randomInt(0, OTP_RANGE).toString().padStart(OTP_LENGTH, '0');
}

export function hashOtp(otp) {
  return crypto.createHmac('sha256', resetSecret()).update(String(otp)).digest('hex');
}

export function verifyOtp(otp, expectedHash) {
  const actual = Buffer.from(hashOtp(otp), 'hex');
  const expected = Buffer.from(expectedHash || '', 'hex');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}
