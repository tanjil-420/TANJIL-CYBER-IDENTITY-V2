'use strict';

const crypto = require('crypto');

function base32Encode(buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const output = [];
  for (const character of String(input).replace(/=+$/u, '').toUpperCase()) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error('Invalid authenticator secret.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function generateTotp(secret, at = Date.now()) {
  if (!Number.isFinite(at) || at < 0) throw new Error('Invalid TOTP time.');
  const counter = Math.floor(at / 30000);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac('sha1', base32Decode(secret)).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24)
    | ((digest[offset + 1] & 255) << 16)
    | ((digest[offset + 2] & 255) << 8)
    | (digest[offset + 3] & 255);
  return String(binary % 1000000).padStart(6, '0');
}

function verifyTotp(secret, code, at = Date.now()) {
  const clean = String(code || '').replace(/\s/gu, '');
  if (!/^\d{6}$/u.test(clean)) return false;
  const supplied = Buffer.from(clean);
  return [-1, 0, 1].some(step => {
    const expected = Buffer.from(generateTotp(secret, at + step * 30000));
    return crypto.timingSafeEqual(expected, supplied);
  });
}

module.exports = { base32Encode, base32Decode, generateTotp, verifyTotp };
