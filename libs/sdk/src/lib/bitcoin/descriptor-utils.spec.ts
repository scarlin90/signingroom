import { describe, it, expect, vi, afterEach } from 'vitest';
import { DescriptorUtils, BIP341_NUMS_PUBKEY } from './descriptor-utils';
import { HDKey } from '@scure/bip32';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function encodeBase58Test(bytes: Uint8Array): string {
  let num = BigInt(0);
  for (const b of bytes) {
    num = (num << BigInt(8)) | BigInt(b);
  }
  const base = BigInt(58);
  let out = '';
  while (num > BigInt(0)) {
    out = BASE58_ALPHABET[Number(num % base)] + out;
    num /= base;
  }
  for (const b of bytes) {
    if (b === 0) out = '1' + out;
    else break;
  }
  return out;
}

async function makeSlip132Key(versionBytes: number[]): Promise<string> {
  const payload = new Uint8Array(78);
  payload.set(versionBytes, 0);
  payload[4] = 1; // depth
  payload.set([0xaa, 0xbb, 0xcc, 0xdd], 5); // parent fingerprint
  payload.fill(0x22, 13, 45); // chain code
  payload[45] = 0x02;
  payload.fill(0x33, 46, 78); // pubkey

  const h1 = new Uint8Array(await crypto.subtle.digest('SHA-256', payload));
  const h2 = new Uint8Array(await crypto.subtle.digest('SHA-256', h1));

  const full = new Uint8Array(82);
  full.set(payload, 0);
  full.set(h2.subarray(0, 4), 78);
  return encodeBase58Test(full);
}

describe('DescriptorUtils', () => {
  const sampleXpub =
    'tpubDFH9dgzveyD8zTbPUFuLrGmCydNvxehyNdUXKJAQN8x4aZ4j6UZqGfnqFrD4NqyaTVGKbvEW54tsvPTK2UoSbCC1PJY8iCNiwTL3yZEHEQ2';
  const sampleRec1 = {
    fingerprint: 'AF4B013D',
    derivationPath: "m/48h/1h/0h/2h",
    xpub: sampleXpub,
  };
  const sampleRec2 = {
    fingerprint: '11223344',
    derivationPath: "m/48'/1'/0'/2'",
    xpub: sampleXpub,
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('BIP-380 Checksum Operations', () => {
    it('should compute, add, get, and verify valid BIP-380 checksums across lengths (mod 3 remainder 0, 1, 2)', () => {
      const body1 = 'wpkh([af4b013d/84h/1h/0h]tpub1234/0/*)';
      const body2 = 'wpkh([af4b013d/84h/1h/0h]tpub12345/0/*)';
      const body3 = 'wpkh([af4b013d/84h/1h/0h]tpub123456/0/*)';

      for (const body of [body1, body2, body3]) {
        const cs = DescriptorUtils.computeChecksum(body);
        expect(cs).toHaveLength(8);

        const withCs = DescriptorUtils.addChecksum(body);
        expect(withCs).toBe(`${body}#${cs}`);
        expect(DescriptorUtils.verifyChecksum(withCs)).toBe(true);
        expect(DescriptorUtils.getChecksum(withCs)).toBe(cs);
        expect(DescriptorUtils.getChecksum(body)).toBe(cs);

        // Re-adding checksum strips prior checksum
        expect(DescriptorUtils.addChecksum(withCs)).toBe(withCs);
      }
    });

    it('should reject invalid checksums, wrong lengths, and invalid characters', () => {
      const body = 'wpkh([af4b013d/84h/1h/0h]tpub1234/0/*)';
      const cs = DescriptorUtils.computeChecksum(body);

      expect(DescriptorUtils.verifyChecksum(`${body}#123`)).toBe(false);
      expect(DescriptorUtils.verifyChecksum(`${body}#${cs.split('').reverse().join('')}`)).toBe(
        false,
      );
      expect(DescriptorUtils.verifyChecksum(`${body}#00000000`)).toBe(false);
      expect(DescriptorUtils.verifyChecksum('bad-char-é#12345678')).toBe(false);
      expect(() => DescriptorUtils.computeChecksum('bad-char-é')).toThrow(
        /Invalid character in descriptor/,
      );
    });
  });

  describe('Key Origin Parsing, Formatting & Extraction', () => {
    it('should parse valid key origin expressions and reject invalid ones', () => {
      const parsed = DescriptorUtils.parseKeyOrigin(`[AF4B013D/48h/1h/0h/2H]${sampleXpub}/<0;1>/*`);
      expect(parsed).toEqual({
        fingerprint: 'af4b013d',
        derivationPath: "m/48'/1'/0'/2'",
        xpub: sampleXpub,
      });

      expect(DescriptorUtils.parseKeyOrigin('invalid')).toBeNull();
      expect(DescriptorUtils.parseKeyOrigin('[123/48h]tpub123')).toBeNull();
    });

    it('should format key expressions for multipath and external-only paths', () => {
      expect(DescriptorUtils.formatKeyExpression(sampleRec1, true)).toBe(
        `[af4b013d/48h/1h/0h/2h]${sampleXpub}/<0;1>/*`,
      );
      expect(DescriptorUtils.formatKeyExpression(sampleRec2, false)).toBe(
        `[11223344/48h/1h/0h/2h]${sampleXpub}/0/*`,
      );
    });

    it('should extract and deduplicate key origins from a descriptor', () => {
      const raw = `wsh(sortedmulti(2,[AF4B013D/48h/1h/0h/2h]${sampleXpub}/<0;1>/*,[af4b013d/48h/1h/0h/2h]${sampleXpub}/<0;1>/*,[11223344/48'/1'/0'/2']${sampleXpub}/<0;1>/*))`;
      const withCs = DescriptorUtils.addChecksum(raw);

      const extracted = DescriptorUtils.extractKeyOrigins(withCs);
      expect(extracted).toHaveLength(2);
      expect(extracted[0].fingerprint).toBe('af4b013d');
      expect(extracted[0].derivationPath).toBe("m/48'/1'/0'/2'");
      expect(extracted[1].fingerprint).toBe('11223344');

      expect(DescriptorUtils.extractKeyOrigins('')).toEqual([]);
    });
  });

  describe('Canonical Descriptor Building & Key Verification', () => {
    it('should build canonical descriptors across all standard script types', () => {
      const types: Array<'sh-sortedmulti' | 'sh-wsh-sortedmulti' | 'wsh-sortedmulti' | 'tr-sortedmulti_a' | 'tr-musig'> = [
        'sh-sortedmulti',
        'sh-wsh-sortedmulti',
        'wsh-sortedmulti',
        'tr-sortedmulti_a',
        'tr-musig',
      ];

      for (const t of types) {
        const built = DescriptorUtils.buildCanonicalDescriptor(2, [sampleRec1, sampleRec2], t);
        expect(DescriptorUtils.verifyChecksum(built.canonicalDescriptor)).toBe(true);
        expect(built.descriptor).toBe(built.canonicalDescriptor);

        if (t === 'sh-sortedmulti') {
          expect(built.canonicalDescriptor).toContain('sh(sortedmulti(2,');
        } else if (t === 'sh-wsh-sortedmulti') {
          expect(built.canonicalDescriptor).toContain('sh(wsh(sortedmulti(2,');
        } else if (t === 'tr-sortedmulti_a') {
          expect(built.canonicalDescriptor).toContain(`tr(${BIP341_NUMS_PUBKEY},sortedmulti_a(2,`);
        } else if (t === 'tr-musig') {
          expect(built.canonicalDescriptor).toContain('tr(musig(');
        } else {
          expect(built.canonicalDescriptor).toContain('wsh(sortedmulti(2,');
        }
      }
    });

    it('should throw when records are empty or threshold is out of range', () => {
      expect(() => DescriptorUtils.buildCanonicalDescriptor(1, [])).toThrow(
        /At least one key origin is required/,
      );
      expect(() => DescriptorUtils.buildCanonicalDescriptor(0, [sampleRec1])).toThrow(
        /Invalid threshold/,
      );
      expect(() => DescriptorUtils.buildCanonicalDescriptor(3, [sampleRec1, sampleRec2])).toThrow(
        /Invalid threshold/,
      );
    });

    it('should verify whether a key origin is present in a checksummed descriptor', () => {
      const built = DescriptorUtils.buildCanonicalDescriptor(
        2,
        [sampleRec1, sampleRec2],
        'wsh-sortedmulti',
      );
      const recNormalized = { ...sampleRec1, fingerprint: 'af4b013d' };

      expect(DescriptorUtils.verifyKeyInDescriptor(built.canonicalDescriptor, recNormalized)).toBe(
        true,
      );

      // Bad checksum
      const badCs = built.canonicalDescriptor.slice(0, -8) + '00000000';
      expect(DescriptorUtils.verifyKeyInDescriptor(badCs, recNormalized)).toBe(false);

      // Mismatched xpub
      expect(
        DescriptorUtils.verifyKeyInDescriptor(built.canonicalDescriptor, {
          ...recNormalized,
          xpub: 'tpubDifferentKey1111111111111111111111111111111111111111111111111111111111111111111111',
        }),
      ).toBe(false);
    });
  });

  describe('Descriptor Validation', () => {
    it('should validate well-formed descriptors with and without checksums', () => {
      const built = DescriptorUtils.buildCanonicalDescriptor(
        2,
        [sampleRec1, sampleRec2],
        'wsh-sortedmulti',
      );
      const validWithCs = DescriptorUtils.validateDescriptor(built.canonicalDescriptor);
      expect(validWithCs.valid).toBe(true);
      expect(validWithCs.checksum).toBe(built.checksum);

      const bodyOnly = built.canonicalDescriptor.split('#')[0];
      const validWithoutCs = DescriptorUtils.validateDescriptor(bodyOnly);
      expect(validWithoutCs.valid).toBe(true);
      expect(validWithoutCs.checksum).toBe(built.checksum);

      expect(DescriptorUtils.validateDescriptor('addr(tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx)').valid).toBe(
        true,
      );
    });

    it('should reject empty, malformed, unbalanced, missing-key, bad-checksum, or invalid-char descriptors', () => {
      expect(DescriptorUtils.validateDescriptor('').error).toBe('Descriptor is required.');
      expect(DescriptorUtils.validateDescriptor('a#b#c').error).toContain('multiple "#"');
      expect(DescriptorUtils.validateDescriptor('invalid(tpub123)').error).toContain(
        'valid script expression',
      );
      expect(DescriptorUtils.validateDescriptor(`wsh(sortedmulti(2,${sampleXpub})` ).error).toContain(
        'unclosed parentheses',
      );
      expect(DescriptorUtils.validateDescriptor(`wsh(sortedmulti(2,${sampleXpub})))`).error).toContain(
        'unbalanced parentheses',
      );
      expect(DescriptorUtils.validateDescriptor('wsh(sortedmulti(2,no_key_here))').error).toContain(
        'does not contain any valid extended public keys',
      );

      const built = DescriptorUtils.buildCanonicalDescriptor(
        2,
        [sampleRec1, sampleRec2],
        'wsh-sortedmulti',
      );
      const wrongCs = built.canonicalDescriptor.slice(0, -8) + 'qqqqqqqq';
      expect(DescriptorUtils.validateDescriptor(wrongCs).error).toContain('Invalid BIP-380 checksum');

      expect(DescriptorUtils.validateDescriptor('wsh(sortedmulti(2,tpub123_é))').error).toBeDefined();
    });
  });

  describe('SLIP-132 Normalization & Key Export Parsing', () => {
    it('should normalize SLIP-132 mainnet and testnet extended keys to xpub/tpub and pass through standard keys', async () => {
      const zpub = await makeSlip132Key([0x04, 0xb2, 0x47, 0x46]); // Zpub
      const vpub = await makeSlip132Key([0x04, 0x5f, 0x1c, 0xf6]); // Vpub

      const normMain = await DescriptorUtils.normalizeExtendedPubKey(zpub);
      const normTest = await DescriptorUtils.normalizeExtendedPubKey(vpub);

      expect(normMain).toMatch(/^xpub/);
      expect(normTest).toMatch(/^tpub/);
      expect(await DescriptorUtils.normalizeExtendedPubKey(sampleXpub)).toBe(sampleXpub);
      expect(await DescriptorUtils.normalizeExtendedPubKey('otherPrefix123')).toBe('otherPrefix123');

      // Short/wrong-length base58 returns unchanged
      expect(await DescriptorUtils.normalizeExtendedPubKey('ZpubShort')).toBe('ZpubShort');
      expect(() => (DescriptorUtils as any).decodeBase58('0OIl')).toThrow(/Invalid Base58 character/);
    });

    it('should parse direct key origin expressions, single-key JSON, multi-script JSON, and single-key descriptors', async () => {
      expect(await DescriptorUtils.parseKeyExport('')).toBeNull();

      // 1. Direct expression
      const direct = await DescriptorUtils.parseKeyExport(
        `[AF4B013D/48h/1h/0h/2h]${sampleXpub}`,
      );
      expect(direct?.fingerprint).toBe('af4b013d');

      // 2. Single-key JSON
      const singleJson = await DescriptorUtils.parseKeyExport(
        JSON.stringify({
          fingerprint: 'AABBCCDD',
          derivationPath: "48h/1h/0h/2h",
          xpub: sampleXpub,
        }),
      );
      expect(singleJson).toEqual({
        fingerprint: 'aabbccdd',
        derivationPath: "m/48'/1'/0'/2'",
        xpub: sampleXpub,
      });

      // 3. Multi-script JSON across scriptType branches
      const multiJson = JSON.stringify({
        xfp: '11223344',
        bip45: { deriv: 'm/45h', xpub: sampleXpub },
        bip48_1: { deriv: 'm/48h/1h/0h/1h', xpub: sampleXpub },
        bip86: { deriv: 'm/86h/1h/0h', xpub: sampleXpub },
        bip48_2: { deriv: 'm/48h/1h/0h/2h', xpub: sampleXpub },
      });

      expect((await DescriptorUtils.parseKeyExport(multiJson, 'sh-sortedmulti'))?.derivationPath).toBe(
        "m/45'",
      );
      expect(
        (await DescriptorUtils.parseKeyExport(multiJson, 'sh-wsh-sortedmulti'))?.derivationPath,
      ).toBe("m/48'/1'/0'/1'");
      expect(
        (await DescriptorUtils.parseKeyExport(multiJson, 'tr-sortedmulti_a'))?.derivationPath,
      ).toBe("m/86'/1'/0'");
      expect(
        (await DescriptorUtils.parseKeyExport(multiJson, 'wsh-sortedmulti'))?.derivationPath,
      ).toBe("m/48'/1'/0'/2'");

      // Invalid JSON / missing fields
      expect(await DescriptorUtils.parseKeyExport('{bad-json')).toBeNull();
      expect(await DescriptorUtils.parseKeyExport(JSON.stringify({ xfp: 'bad' }))).toBeNull();
      expect(
        await DescriptorUtils.parseKeyExport(JSON.stringify({ xfp: '11223344' })),
      ).toBeNull();

      // 4. Single-key descriptor fallback
      const singleDesc = `wpkh([11223344/84h/1h/0h]${sampleXpub}/0/*)`;
      const fromDesc = await DescriptorUtils.parseKeyExport(
        DescriptorUtils.addChecksum(singleDesc),
      );
      expect(fromDesc?.fingerprint).toBe('11223344');

      expect(await DescriptorUtils.parseKeyExport('unrecognized-text')).toBeNull();
    });
  });

  describe('External Descriptor Export', () => {
    it('should convert multipath (<0;1>/*) to external (0/*) with valid checksum and named JSON', () => {
      const built = DescriptorUtils.buildCanonicalDescriptor(
        2,
        [sampleRec1, sampleRec2],
        'wsh-sortedmulti',
      );
      const exported = DescriptorUtils.toExternalDescriptorExport(
        built.canonicalDescriptor,
        'My Very Long Treasury Wallet Name',
      );

      expect(exported.externalDescriptor).toContain('/0/*');
      expect(exported.externalDescriptor).not.toContain('<0;1>');
      expect(DescriptorUtils.verifyChecksum(exported.externalDescriptor)).toBe(true);

      const parsedJson = JSON.parse(exported.namedJson);
      expect(parsedJson.name).toBe('My Very Long Treasur'); // sliced to 20 chars
      expect(parsedJson.desc).toBe(exported.externalDescriptor);
    });
  });

  describe('First Receive Address Derivation & BSMS Export', () => {
    const TESTNET_VERSIONS = { private: 0x04358394, public: 0x043587cf };
    const tpub1 = HDKey.fromMasterSeed(new Uint8Array(32).fill(1), TESTNET_VERSIONS)
      .derive("m/48'/1'/0'/2'")
      .publicExtendedKey;
    const tpub2 = HDKey.fromMasterSeed(new Uint8Array(32).fill(2), TESTNET_VERSIONS)
      .derive("m/48'/1'/0'/2'")
      .publicExtendedKey;
    const records = [
      { fingerprint: '11223344', derivationPath: "m/48'/1'/0'/2'", xpub: tpub1 },
      { fingerprint: '55667788', derivationPath: "m/48'/1'/0'/2'", xpub: tpub2 },
    ];

    it('should derive valid /0/0 first receive addresses for all standard script types on signet', () => {
      const legacy = DescriptorUtils.deriveFirstReceiveAddress(
        { scriptType: 'sh-sortedmulti', threshold: 2 },
        records,
        'signet',
      );
      const nested = DescriptorUtils.deriveFirstReceiveAddress(
        { scriptType: 'sh-wsh-sortedmulti', threshold: 2 },
        records,
        'signet',
      );
      const segwit = DescriptorUtils.deriveFirstReceiveAddress(
        { scriptType: 'wsh-sortedmulti', threshold: 2 },
        records,
        'signet',
      );
      const taproot = DescriptorUtils.deriveFirstReceiveAddress(
        { scriptType: 'tr-sortedmulti_a', threshold: 2 },
        records,
        'signet',
      );
      const musig = DescriptorUtils.deriveFirstReceiveAddress(
        { scriptType: 'tr-musig', threshold: 2 },
        records,
        'signet',
      );

      expect(legacy).toMatch(/^2/);
      expect(nested).toMatch(/^2/);
      expect(segwit).toMatch(/^tb1q/);
      expect(taproot).toMatch(/^tb1p/);
      expect(musig).toMatch(/^tb1p/);

      // Deterministic regardless of input key order
      const segwitReversed = DescriptorUtils.deriveFirstReceiveAddress(
        { scriptType: 'wsh-sortedmulti', threshold: 2 },
        [...records].reverse(),
        'signet',
      );
      expect(segwitReversed).toBe(segwit);
    });

    it('should return null for custom policies, empty records, or invalid xpubs', () => {
      expect(
        DescriptorUtils.deriveFirstReceiveAddress({ scriptType: 'custom', threshold: 2 }, records, 'signet'),
      ).toBeNull();
      expect(
        DescriptorUtils.deriveFirstReceiveAddress({ scriptType: 'wsh-sortedmulti', threshold: 2 }, [], 'signet'),
      ).toBeNull();
      expect(
        DescriptorUtils.deriveFirstReceiveAddress(
          { scriptType: 'wsh-sortedmulti', threshold: 1 },
          [{ fingerprint: '11223344', derivationPath: "m/48'/1'/0'/2'", xpub: 'not-a-valid-tpub' }],
          'signet',
        ),
      ).toBeNull();
    });

    it('should format a valid 4-line BIP-129 BSMS 1.0 export', () => {
      const built = DescriptorUtils.buildCanonicalDescriptor(2, records, 'wsh-sortedmulti');
      const firstAddr = DescriptorUtils.deriveFirstReceiveAddress(
        { scriptType: 'wsh-sortedmulti', threshold: 2 },
        records,
        'signet',
      )!;

      const bsms = DescriptorUtils.toBsmsExport(built.canonicalDescriptor, firstAddr);
      const lines = bsms.split('\n');

      expect(lines).toHaveLength(4);
      expect(lines[0]).toBe('BSMS 1.0');
      expect(lines[1]).toContain('/**');
      expect(lines[1]).not.toContain('#');
      expect(lines[1]).not.toContain('<0;1>');
      expect(lines[2]).toBe('/0/*,/1/*');
      expect(lines[3]).toBe(firstAddr);
    });
  });
});