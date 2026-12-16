'use strict';
const assert = require('node:assert/strict');
const { base32Encode, generateTotp, verifyTotp } = require('../utils/totp');
const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
const vectors = [
  [59000, '287082'],
  [1111111109000, '081804'],
  [1111111111000, '050471'],
  [1234567890000, '005924'],
  [2000000000000, '279037'],
  [20000000000000, '353130']
];
for (const [time, expected] of vectors) {
  assert.equal(generateTotp(secret, time), expected, `RFC 6238 vector at ${time}`);
  assert.equal(verifyTotp(secret, expected, time), true, `verify RFC 6238 vector at ${time}`);
}
assert.equal(verifyTotp(secret, '00000', 59000), false);
console.log(`TOTP security tests passed: ${vectors.length} RFC 6238 vectors + invalid-code check.`);
