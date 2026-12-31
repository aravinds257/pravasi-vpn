import test from 'node:test';
import assert from 'node:assert/strict';
import {
  derivePublicKey as browserDerivePub,
  generateKeyPair as browserGenKp,
  isValidWgKey as browserIsValid,
} from '../docs/lib/x25519.js';
import {
  derivePublicKey as nodeDerivePub,
  generateKeyPair as nodeGenKp,
} from '../src/crypto/wireguard.mjs';
import {
  encodeQr,
  buildDataCodewords,
  splitAndAddEccBlocks,
  gfVerifySyndromes,
  renderQrSvg,
} from '../docs/lib/qrcode.js';

test('Browser pure-JS X25519 matches RFC 7748 Section 6.1 test vector', () => {
  const privHex = '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a';
  const expectedPubHex = '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a';
  const privB64 = Buffer.from(privHex, 'hex').toString('base64');
  const expectedPubB64 = Buffer.from(expectedPubHex, 'hex').toString('base64');

  assert.equal(browserDerivePub(privB64), expectedPubB64);
});

test('Browser pure-JS X25519 agrees with Node OpenSSL X25519 on random keys', () => {
  for (let i = 0; i < 5; i++) {
    const nodeKp = nodeGenKp();
    assert.equal(browserIsValid(nodeKp.privateKey), true);
    assert.equal(browserDerivePub(nodeKp.privateKey), nodeKp.publicKey);

    const browserKp = browserGenKp();
    assert.equal(nodeDerivePub(browserKp.privateKey), browserKp.publicKey);
  }
});

test('Browser QR encoder passes zero-syndrome Reed-Solomon checks', () => {
  const payload = '[Interface]\nPrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\nAddress = 10.91.0.2/32\n[Peer]\nAllowedIPs = 164.100.0.0/16, 10.91.0.1/32\n';
  const bytes = new TextEncoder().encode(payload);
  const qr = encodeQr(payload, { ecc: 'L' });
  const data = buildDataCodewords(bytes, qr.version, 'L');
  const { blocks, eccBlocks, blockEccLen } = splitAndAddEccBlocks(data, qr.version, 'L');
  for (let i = 0; i < blocks.length; i++) {
    const codeword = new Uint8Array(blocks[i].length + eccBlocks[i].length);
    codeword.set(blocks[i], 0);
    codeword.set(eccBlocks[i], blocks[i].length);
    assert.ok(gfVerifySyndromes(codeword, blockEccLen).every((s) => s === 0));
  }
  const svgRes = renderQrSvg(payload, { ecc: 'L' });
  assert.match(svgRes.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
});
