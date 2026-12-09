import { KeyOriginRecord, DescriptorScriptType} from '../types/client-events';



export const BIP341_NUMS_PUBKEY =
  '50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0';

const INPUT_CHARSET =
  '0123456789()[],\'/*abcdefgh@:$%{}IJKLMNOPQRSTUVWXYZ&+-.;<=>?!^_|~ijklmnopqrstuvwxyzABCDEFGH`#"\\ ';
const CHECKSUM_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

const BI_0 = BigInt(0);
const BI_1 = BigInt(1);
const BI_2 = BigInt(2);
const BI_4 = BigInt(4);
const BI_5 = BigInt(5);
const BI_8 = BigInt(8);
const BI_16 = BigInt(16);
const BI_31 = BigInt(31);
const BI_35 = BigInt(35);
const BI_MASK = BigInt('0x7ffffffff');
const GEN = [
  BigInt('0xf5dee51989'),
  BigInt('0xa9fdca3312'),
  BigInt('0x1bab10e32d'),
  BigInt('0x3706b1677a'),
  BigInt('0x644d626ffd'),
];

export class DescriptorUtils {
  private static polymod(c: bigint, val: bigint): bigint {
    const c0 = c >> BI_35;
    c = ((c & BI_MASK) << BI_5) ^ val;
    if (c0 & BI_1) c ^= GEN[0];
    if (c0 & BI_2) c ^= GEN[1];
    if (c0 & BI_4) c ^= GEN[2];
    if (c0 & BI_8) c ^= GEN[3];
    if (c0 & BI_16) c ^= GEN[4];
    return c;
  }

  /**
   * Computes the 8-character BIP-380 checksum for a descriptor string (without `#checksum`).
   */
  static computeChecksum(descriptorBody: string): string {
    let c = BI_1;
    let cls = 0;
    let clscount = 0;

    for (const ch of descriptorBody) {
      const pos = INPUT_CHARSET.indexOf(ch);
      if (pos === -1) {
        throw new Error(`Invalid character in descriptor: "${ch}"`);
      }
      c = this.polymod(c, BigInt(pos & 31));
      cls = cls * 3 + (pos >> 5);
      clscount++;
      if (clscount === 3) {
        c = this.polymod(c, BigInt(cls));
        cls = 0;
        clscount = 0;
      }
    }

    if (clscount > 0) {
      c = this.polymod(c, BigInt(cls));
    }
    for (let j = 0; j < 8; j++) {
      c = this.polymod(c, BI_0);
    }
    c ^= BI_1;

    let checksum = '';
    for (let j = 0; j < 8; j++) {
      checksum += CHECKSUM_CHARSET[Number((c >> BigInt(5 * (7 - j))) & BI_31)];
    }
    return checksum;
  }

  /** Strips any existing `#checksum` and appends a freshly computed BIP-380 checksum. */
  static addChecksum(descriptor: string): string {
    const body = descriptor.trim().split('#')[0];
    return `${body}#${this.computeChecksum(body)}`;
  }

  /** Extracts the `#checksum` from a descriptor, or computes it if omitted. */
  static getChecksum(descriptor: string): string {
    const trimmed = descriptor.trim();
    const parts = trimmed.split('#');
    return parts.length === 2 ? parts[1] : this.computeChecksum(parts[0]);
  }

  /** Validates that a descriptor has a well-formed, matching BIP-380 checksum. */
  static verifyChecksum(descriptor: string): boolean {
    const parts = descriptor.trim().split('#');
    if (parts.length !== 2 || parts[1].length !== 8) return false;
    try {
      return this.computeChecksum(parts[0]) === parts[1];
    } catch {
      return false;
    }
  }

  /**
   * Parses a standard key-origin expression like `[af4b013d/48h/0h/0h/2h]xpub6D...`
   * into a normalized KeyOriginRecord.
   */
  static parseKeyOrigin(input: string): KeyOriginRecord | null {
    const clean = input.trim();
    const match = clean.match(/^\[([a-fA-F0-9]{8})\/([0-9'hH/]+)\]([A-Za-z0-9]+)(?:\/.*)?$/);
    if (!match) return null;

    const fingerprint = match[1].toLowerCase();
    const normalizedPath = `m/${match[2].replace(/[hH]/g, "'")}`;
    const xpub = match[3];

    return { fingerprint, derivationPath: normalizedPath, xpub };
  }

  /** Formats a KeyOriginRecord into canonical `[fp/path]xpub/<0;1>/*` descriptor key syntax. */
  static formatKeyExpression(record: KeyOriginRecord, multipath = true): string {
    const fp = record.fingerprint.toLowerCase();
    const pathBody = record.derivationPath.replace(/^m\//i, '').replace(/'/g, 'h');
    const suffix = multipath ? '/<0;1>/*' : '/0/*';
    return `[${fp}/${pathBody}]${record.xpub}${suffix}`;
  }

  /**
   * Builds a canonical, checksummed multisig descriptor from collected KeyOriginRecords.
   * Keys are sorted lexicographically by key expression for deterministic cross-client output.
   */
  static buildCanonicalDescriptor(
    threshold: number,
    records: KeyOriginRecord[],
    scriptType: DescriptorScriptType = 'wsh-sortedmulti',
  ): { descriptor: string; canonicalDescriptor: string; checksum: string } {
    if (records.length === 0) {
      throw new Error('At least one key origin is required.');
    }
    if (threshold < 1 || threshold > records.length) {
      throw new Error(`Invalid threshold ${threshold} for ${records.length} keys.`);
    }

    const sortedKeys = records
      .map((r) => this.formatKeyExpression(r, true))
      .sort((a, b) => a.localeCompare(b));

    let body = '';
    if (scriptType === 'sh-sortedmulti') {
      body = `sh(sortedmulti(${threshold},${sortedKeys.join(',')}))`;
    } else if (scriptType === 'sh-wsh-sortedmulti') {
      body = `sh(wsh(sortedmulti(${threshold},${sortedKeys.join(',')})))`;
    } else if (scriptType === 'wsh-sortedmulti') {
      body = `wsh(sortedmulti(${threshold},${sortedKeys.join(',')}))`;
    } else if (scriptType === 'tr-sortedmulti_a') {
      body = `tr(${BIP341_NUMS_PUBKEY},sortedmulti_a(${threshold},${sortedKeys.join(',')}))`;
    } else if (scriptType === 'tr-musig') {
      body = `tr(musig(${sortedKeys.join(',')}))`;
    }

    const checksum = this.computeChecksum(body);
    const canonicalDescriptor = `${body}#${checksum}`;
    return { descriptor: canonicalDescriptor, canonicalDescriptor, checksum };
  }

  /**
   * Verifies locally that a published descriptor has a valid checksum and contains
   * the signer's expected fingerprint and xpub without tampering.
   */
  static verifyKeyInDescriptor(descriptor: string, record: KeyOriginRecord): boolean {
    if (!this.verifyChecksum(descriptor)) return false;
    const fp = record.fingerprint.toLowerCase();
    return descriptor.toLowerCase().includes(`[${fp}/`) && descriptor.includes(record.xpub);
  }

  /**
   * Extracts all `[fingerprint/path]xpub` key-origin records embedded in a descriptor string.
   * Deduplicates by lowercase master fingerprint.
   */
  static extractKeyOrigins(descriptor: string): KeyOriginRecord[] {
    if (!descriptor) return [];
    const body = descriptor.trim().split('#')[0];
    const regex =
      /\[([a-fA-F0-9]{8})\/([0-9'hH/]+)\]([A-Za-z0-9]{66,130})/g;

    const map = new Map<string, KeyOriginRecord>();
    let match: RegExpExecArray | null;

    while ((match = regex.exec(body)) !== null) {
      const fingerprint = match[1].toLowerCase();
      if (!map.has(fingerprint)) {
        map.set(fingerprint, {
          fingerprint,
          derivationPath: `m/${match[2].replace(/[hH]/g, "'")}`,
          xpub: match[3],
        });
      }
    }

    return Array.from(map.values());
  }

  /**
   * Structurally validates a Bitcoin output descriptor (top-level script expression,
   * balanced parentheses/brackets, key material presence, and optional BIP-380 checksum).
   */
  static validateDescriptor(input: string): { valid: boolean; error?: string; checksum?: string } {
    const trimmed = (input || '').trim();
    if (!trimmed) {
      return { valid: false, error: 'Descriptor is required.' };
    }

    const hashParts = trimmed.split('#');
    if (hashParts.length > 2) {
      return { valid: false, error: 'Descriptor cannot contain multiple "#" checksum separators.' };
    }

    const body = hashParts[0];
    const providedChecksum = hashParts[1];

    // Must start with a valid BIP-380/386/390 top-level expression and end with ')'
    if (!/^(wsh|sh|tr|wpkh|pkh|pk|multi|sortedmulti|combo|addr|raw)\(.+\)$/.test(body)) {
      return {
        valid: false,
        error: 'Descriptor must be a valid script expression (e.g. wsh(...), sh(...), tr(...)).',
      };
    }

    // Balanced parentheses and key-origin brackets
    let parens = 0;
    let brackets = 0;
    for (const ch of body) {
      if (ch === '(') parens++;
      else if (ch === ')') parens--;
      else if (ch === '[') brackets++;
      else if (ch === ']') brackets--;
      if (parens < 0 || brackets < 0) {
        return { valid: false, error: 'Descriptor has unbalanced parentheses or brackets.' };
      }
    }
    if (parens !== 0 || brackets !== 0) {
      return { valid: false, error: 'Descriptor has unclosed parentheses or brackets.' };
    }

    // Must contain at least one extended public key or hex public key (unless addr/raw)
    const isAddrOrRaw = /^(addr|raw)\(/.test(body);
    const hasKeyMaterial =
      /\b([xtuyzvYZUV]pub[A-Za-z0-9]{66,130}|(02|03)[0-9a-fA-F]{64}|04[0-9a-fA-F]{128}|[0-9a-fA-F]{64})\b/.test(
        body,
      );
    if (!isAddrOrRaw && !hasKeyMaterial) {
      return {
        valid: false,
        error: 'Descriptor does not contain any valid extended public keys (xpub/tpub) or public keys.',
      };
    }

    // 4. Verify character set and BIP-380 checksum
    try {
      const computed = this.computeChecksum(body);
      if (providedChecksum !== undefined && providedChecksum !== computed) {
        return {
          valid: false,
          error: `Invalid BIP-380 checksum (expected #${computed}, got #${providedChecksum}).`,
        };
      }
      return { valid: true, checksum: computed };
    } catch (e: any) {
      return { valid: false, error: e?.message || 'Descriptor contains invalid characters.' };
    }
  }
}