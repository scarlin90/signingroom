import { TestBed } from '@angular/core/testing';
import { UrService } from './ur.service';
import { vi } from 'vitest';

describe('UrService', () => {
  let service: UrService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(UrService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('processFragment', () => {
    it('should coerce lowercase UR fragments to uppercase before decoding', () => {
      vi.spyOn(service['decoder'], 'receivePart').mockImplementation(() => {});

      const lowerFragment = 'ur:crypto-psbt/1-1/lp...';
      service.processFragment(lowerFragment);

      expect(service['decoder'].receivePart).toHaveBeenCalledWith(lowerFragment.toUpperCase());
    });

    it('should bypass UR decoder and return BBQr directly', () => {
      const bbqrFragment = 'B$1234567890';
      const result = service.processFragment(bbqrFragment);

      expect(result).toBeDefined();
    });

    it('should strip the CBOR wrapper to expose raw PSBT magic bytes on successful decode', () => {
      vi.spyOn(service['decoder'], 'receivePart').mockImplementation(() => {});

      const mockCborBuffer = new Uint8Array([
        0x59, 0x01, 0x2c, 0x70, 0x73, 0x62, 0x74, 0xff, 0x01, 0x02,
      ]).buffer;

      vi.spyOn(service['decoder'], 'isComplete').mockReturnValue(true);
      vi.spyOn(service['decoder'], 'isSuccess').mockReturnValue(true);
      vi.spyOn(service['decoder'], 'resultUR').mockReturnValue({ cbor: mockCborBuffer } as any);
      vi.spyOn(service, 'resetDecoder');

      const result = service.processFragment('UR:CRYPTO-PSBT/1-1/MOCK');

      expect(result).toBe('70736274ff0102');
      expect(service.resetDecoder).toHaveBeenCalled();
    });

    it('should set an error state if the UR checksum fails', () => {
      vi.spyOn(service['decoder'], 'receivePart').mockImplementation(() => {});

      vi.spyOn(service['decoder'], 'isComplete').mockReturnValue(true);
      vi.spyOn(service['decoder'], 'isSuccess').mockReturnValue(false);
      vi.spyOn(service, 'resetDecoder');

      service.processFragment('UR:CRYPTO-PSBT/1-1/BADCHECKSUM');

      expect(service.scanError()).toBe('UR checksum failed. Please rescan.');
      expect(service.resetDecoder).toHaveBeenCalled();
    });

    it('should catch catastrophic outer errors gracefully', () => {
      // Passing null will crash upper.toUpperCase() and trigger the catch block
      const result = service.processFragment(null as any);

      expect(service.scanError()).toBe('Invalid QR data received.');
      expect(result).toBeNull();
    });

    it('should handle UR decoding payload extraction failures safely', () => {
      vi.spyOn(service['decoder'], 'receivePart').mockImplementation(() => {});
      vi.spyOn(service['decoder'], 'isComplete').mockReturnValue(true);
      vi.spyOn(service['decoder'], 'isSuccess').mockReturnValue(true);

      vi.spyOn(service['decoder'], 'resultUR').mockImplementation(() => {
        throw new Error('Extraction Boom');
      });
      vi.spyOn(console, 'error').mockImplementation(() => {});

      const result = service.processFragment('UR:CRYPTO-PSBT/1-1/MOCK');

      expect(result).toBeNull();
      expect(service.scanError()).toBe('UR decoded but payload extraction failed');
    });
  });

  describe('generateFrames (Export)', () => {
    it('should generate UR frames from a valid PSBT base64 string', () => {
      const mockPsbtBase64 = 'cHNidP8BAg==';
      const frames = service.generateFrames(mockPsbtBase64, 50);

      expect(Array.isArray(frames)).toBe(true);
      expect(frames.length).toBeGreaterThan(0);
      expect(frames[0].toUpperCase().startsWith('UR:CRYPTO-PSBT')).toBe(true);
    });
  });

  describe('BBQr Processing (B$)', () => {
    it('should correctly identify and route a single-part BBQr code', () => {
      // B$HP0100 -> Hex encoding (H), Padding (P), 01 total part, 00 index
      const result = service.processFragment('B$HP0100MOCKHEXDATA');

      // Since it succeeds, resetDecoder() is called, which brings progress back to 0
      expect(service.scanProgress()).toBe(0);
      expect(result).toBe('MOCKHEXDATA');
    });

    it('should accumulate multi-part BBQr frames and return null while incomplete', () => {
      // 02 total parts, 00 index (1st part)
      const result = service.processFragment('B$HP0200MOCKPART1');

      expect(result).toBeNull();
      expect(service.scanProgress()).toBe(0.5);
    });

    it('should handle duplicate BBQr frames gracefully without failing', () => {
      service.processFragment('B$HP0200MOCKPART1');
      const progressAfterFirst = service.scanProgress();

      // Send duplicate
      const result = service.processFragment('B$HP0200MOCKPART1');

      expect(result).toBeNull();
      expect(service.scanProgress()).toBe(progressAfterFirst);
      expect(service.scanError()).toBeNull();
    });

    it('should catch errors when BBQr parsing throws an exception on final assembly', () => {
      // Z encoding (Zlib) -> 'B$ZP0200' and 'B$ZP0201'
      service.processFragment('B$ZP0200INVALID');
      service.processFragment('B$ZP0201GARBAGE');

      expect(service.scanError()).toBe('Decoding failure. Check wallet settings.');
    });
  });

  describe('generateBBQrFrames (Export)', () => {
    it('should generate BBQr frames from a valid PSBT base64 string', () => {
      const mockPsbtBase64 = 'cHNidP8BAg==';
      // Set char limit to 10 so it splits our tiny mock into multiple frames
      const frames = service.generateBBQrFrames(mockPsbtBase64, 10);

      expect(Array.isArray(frames)).toBe(true);
      expect(frames.length).toBeGreaterThan(0);
      expect(frames[0].startsWith('B$HP')).toBe(true);
    });

    it('should throw an error if the PSBT is too massive for BBQr', () => {
      // Force an artificial overflow by setting charsPerFrame to 1 on a large string
      const massiveBase64 = 'a'.repeat(2000);
      expect(() => service.generateBBQrFrames(massiveBase64, 1)).toThrow('PSBT too large for BBQr');
    });
  });

  describe('BBQr Base32 & Zlib (processFragment)', () => {
    it('should decode Base32 BBQr frames (encoding "2") to hex', () => {
      // "hello" in ASCII -> "68656c6c6f" in hex; Base32 of "hello" is "NBSWY3DP"
      const result = service.processFragment('B$2U0100NBSWY3DP');
      expect(result).toBe('68656c6c6f');
      expect(service.scanProgress()).toBe(0);
    });
  });

  describe('generateBBQrTextFrames & generateUrTextFrames', () => {
    it('should generate BBQr text frames for Unicode and JSON payloads', () => {
      const textFrames = service.generateBBQrTextFrames('wsh(sortedmulti(2,...))', 'U', 12);
      expect(textFrames.length).toBeGreaterThan(1);
      expect(textFrames[0].startsWith('B$2U')).toBe(true);

      const jsonFrames = service.generateBBQrTextFrames('{"xfp":"aabbccdd"}', 'J', 100);
      expect(jsonFrames).toHaveLength(1);
      expect(jsonFrames[0].startsWith('B$2J0100')).toBe(true);
    });

    it('should throw when text BBQr payload exceeds 1295 chunks', () => {
      expect(() => service.generateBBQrTextFrames('x'.repeat(2000), 'U', 1)).toThrow(
        'Payload too large for BBQr',
      );
    });

    it('should generate animated UR frames from plain text', () => {
      const frames = service.generateUrTextFrames('[aabbccdd/48h/1h/0h/2h]tpub1234', 40);
      expect(Array.isArray(frames)).toBe(true);
      expect(frames.length).toBeGreaterThan(0);
      expect(frames[0].startsWith('UR:')).toBe(true);
    });
  });

  describe('processTextFragment (Plain Text, UR & BBQr)', () => {
    it('should return trimmed plain text / JSON / key-origin strings directly', () => {
      const keyExpr =
        '  [aabbccdd/48h/1h/0h/2h]tpubDFH9dgzveyD8zTbPUFuLrGmCydNvxehyNdUXKJAQN8x4aZ4j6UZqGfnqFrD4NqyaTVGKbvEW54tsvPTK2UoSbCC1PJY8iCNiwTL3yZEHEQ2  ';
      expect(service.processTextFragment(keyExpr)).toBe(keyExpr.trim());
      expect(service.scanError()).toBeNull();
    });

    it('should handle invalid input and errors gracefully in processTextFragment', () => {
      expect(service.processTextFragment(null as any)).toBeNull();
      expect(service.scanError()).toBe('Invalid QR data received.');

      vi.spyOn(console, 'error').mockImplementation(() => {});
      service.processTextFragment('B$ZP0100INVALID_DEFLATE_DATA');
      expect(service.scanError()).toBe('Decoding failure. Check wallet export format.');
      expect(service.scanProgress()).toBe(0);
    });

    it('should round-trip text through generateUrTextFrames and processTextFragment', () => {
      const original = '[aabbccdd/48h/1h/0h/2h]tpub1234567890';
      const frames = service.generateUrTextFrames(original, 200);

      let decoded: string | null = null;
      for (const f of frames) {
        decoded = service.processTextFragment(f);
        if (decoded) break;
      }

      expect(decoded).toBe(original);
    });

    it('should round-trip text through generateBBQrTextFrames (H, 2, and multi-part) and processTextFragment', () => {
      const original = '{"xfp":"aabbccdd","deriv":"m/48h/1h/0h/2h"}';

      // Base32 ('2') multi-part
      const b32Frames = service.generateBBQrTextFrames(original, 'J', 16);
      expect(b32Frames.length).toBeGreaterThan(1);

      let decodedB32: string | null = null;
      for (let i = 0; i < b32Frames.length - 1; i++) {
        expect(service.processTextFragment(b32Frames[i])).toBeNull();
      }
      decodedB32 = service.processTextFragment(b32Frames[b32Frames.length - 1]);
      expect(decodedB32).toBe(original);

      // Hex ('H') single-part
      const hexPayload = Array.from(new TextEncoder().encode(original))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
      expect(service.processTextFragment(`B$HU0100${hexPayload}`)).toBe(original);
    });

    it('should handle UR checksum failure and incomplete UR fragments in processTextFragment', () => {
      vi.spyOn(service['decoder'], 'receivePart').mockImplementation(() => {});
      vi.spyOn(service['decoder'], 'isComplete').mockReturnValue(true);
      vi.spyOn(service['decoder'], 'isSuccess').mockReturnValue(false);

      expect(service.processTextFragment('UR:BYTES/1-1/BAD')).toBeNull();
      expect(service.scanError()).toBe('UR checksum failed. Please rescan.');
    });
  });
});
