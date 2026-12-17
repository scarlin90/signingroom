import { describe, it, expect, vi, beforeAll } from 'vitest';
import { RoomAuditor } from './room-auditor';
import { RoomState } from '../relay/room-state-store';
import { TxDetails, SignerStatus } from './psbt-utils';
import { DescriptorUtils } from './descriptor-utils';
import { jsPDF } from 'jspdf';
import { webcrypto } from 'node:crypto';

describe('RoomAuditor', () => {
  beforeAll(() => {
    if (typeof global !== 'undefined' && !global.crypto) {
      Object.defineProperty(global, 'crypto', {
        value: webcrypto,
        writable: true,
        configurable: true,
      });
    }
  });

  const createMockDoc = (): jsPDF => {
    return {
      internal: {
        getNumberOfPages: vi.fn().mockReturnValue(1),
        pageSize: { getWidth: vi.fn().mockReturnValue(210), getHeight: vi.fn().mockReturnValue(297) },
      },
      addPage: vi.fn(),
      setPage: vi.fn(),
      setFont: vi.fn(),
      setFontSize: vi.fn(),
      setTextColor: vi.fn(),
      text: vi.fn(),
      getTextWidth: vi.fn().mockReturnValue(50),
      textWithLink: vi.fn(),
      setDrawColor: vi.fn(),
      setLineWidth: vi.fn(),
      line: vi.fn(),
      splitTextToSize: vi.fn().mockImplementation((text) => [text]),
      getImageProperties: vi.fn().mockReturnValue({ width: 550, height: 160 }),
      addImage: vi.fn(),
      saveGraphicsState: vi.fn(),
      setGState: vi.fn(),
      restoreGraphicsState: vi.fn(),
      GState: class MockGState {
        constructor() {}
      },
    } as unknown as jsPDF;
  };

  const mockState: RoomState = {
    roomId: 'room-123',
    roomName: 'Test Room',
    network: 'testnet',
    createdAt: 1672531200000,
    isLocked: false,
    protocolVersion: '1.0.0',
    participants: {
      'sess-1': { id: 'sess-1', role: 'admin', displayName: 'Alice' },
      'sess-2': { id: 'sess-2', role: 'guest', displayName: 'Bob' },
    },
    psbt: 'mock-psbt',
    signatures: [],
    connectedCount: 2,
    expiresAt: 1672531200000 + 86400000,
    signerLabels: { aabbccdd: 'Cold Storage' },
    addressLabels: { tb1qinput: 'Primary Vault', tb1qmockaddress: 'Corporate Treasury' },
    auditLog: [
      { timestamp: 1672531200000, event: 'Room Created', user: 'System', detail: 'Init' },
      { timestamp: 1672531250000, event: 'Guest Joined', user: 'Bob', detail: 'From IP' },
    ],
    whitelist: ['tb1qmockaddress'],
    finalTxId: 'txid-12345',
    finalTxHex: '01000000mockhex',
  };

  const mockTx: TxDetails = {
    txId: 'mock-tx-id',
    amount: 50000000, // 0.5 BTC
    fee: 1000,
    vBytes: 150,
    feeRate: 6.66,
    inputs: 1,
    inputsList: [
      {
        address: 'tb1qinput',
        amount: 50001000,
        txId: 'old-tx',
        vout: 0,
        scriptType: 'P2TR',
        sequence: 0,
        isRbfEnabled: true,
      },
    ],
    outputs: [
      { address: 'tb1qmockaddress', amount: 40000000, isChange: false, scriptType: 'P2TR' }, // Whitelisted
      { address: 'tb1qchange', amount: 10000000, isChange: true, scriptType: 'P2WSH' }, // Change
      { address: 'tb1qbad', amount: 0, isChange: false, scriptType: 'P2SH' }, // Unverified
    ],
    lockTime: 900000,
    hasRelativeTimelock: true,
    relativeTimelockValue: '144 Blocks',
    isRbfEnabled: true,
  };

  const mockSigners: SignerStatus[] = [
    { fingerprint: 'aabbccdd', signed: true },
    { fingerprint: 'eeff0011', signed: false },
  ];

  // Valid BIP-380 canonical descriptor for Descriptor Room tests
  const key1 = {
    fingerprint: 'aabbccdd',
    derivationPath: "48'/1'/0'/2'",
    xpub: 'tpubDFH9dgzveyD8zTbPUFuLrGmCydNvxehyNdUXKJAQN8x4aZ4j6UZqGfnqFrD4NqyaTVGKbvEW54tsvPTK2UoSbCC1PJY8iCNiwTL3yZEHEQ2',
  };
  const key2 = {
    fingerprint: 'eeff0011',
    derivationPath: "48'/1'/0'/2'",
    xpub: 'tpubDFH9dgzveyD8zTbPUFuLrGmCydNvxehyNdUXKJAQN8x4aZ4j6UZqGfnqFrD4NqyaTVGKbvEW54tsvPTK2UoSbCC1PJY8iCNiwTL3yZEHEQ2',
  };
  const builtCanonical = DescriptorUtils.buildCanonicalDescriptor(
    2,
    [key1, key2],
    'wsh-sortedmulti',
  );

  const mockDescriptorState: RoomState = {
    ...mockState,
    roomType: 'descriptor',
    roomName: 'Treasury, "Alpha" Setup',
    network: 'bitcoin',
    psbt: '',
    finalTxId: undefined,
    finalTxHex: undefined,
    descriptor: builtCanonical.descriptor,
    canonicalDescriptor: builtCanonical.canonicalDescriptor,
    descriptorPolicy: {
      scriptType: 'wsh-sortedmulti',
      threshold: 2,
      totalCosigners: 2,
    },
    keyOrigins: {
      aabbccdd: key1,
      eeff0011: key2,
    },
    attestations: {
      aabbccdd: {
        fingerprint: 'aabbccdd',
        canonicalChecksum: builtCanonical.checksum,
        verifiedAt: 1672531300000,
      },
    },
  };

  describe('CSV Generation & Export', () => {
    it('should correctly format settlement data into a CSV string including RBF flag', () => {
      const csv = RoomAuditor.getSettlementCsvData(mockState, mockTx, mockSigners);
      expect(csv).toContain(
        'Date,Room ID,Network,TXID,Total Amount (BTC),Fee Rate (sats/vB),RBF Enabled',
      );
      expect(csv).toContain('room-123');
      expect(csv).toContain('0.50000000');
      expect(csv).toContain('Yes'); // RBF Enabled
      expect(csv).toContain('aabbccdd(Signed)');
      expect(csv).toContain('eeff0011(Unsigned)');
      expect(csv).toContain('Alice [Coordinator] (sess-1)');
      expect(csv).toContain('Signed & Ready');
    });

    it('should handle missing state data gracefully when generating settlement CSV', () => {
      const emptyState = {
        ...mockState,
        participants: undefined,
        finalTxHex: undefined,
        finalTxId: undefined,
      };
      const csv = RoomAuditor.getSettlementCsvData(emptyState as any, mockTx, []);
      expect(csv).toContain('Pending Signatures');
      expect(csv).toContain('Pending'); // TXID fallback
      expect(csv).toContain('""'); // Empty signers/witnesses strings
    });

    it('should fallback to Anonymous and 0 for missing participant names and tx maps', () => {
      const edgeState = {
        ...mockState,
        participants: {
          'sess-3': { id: 'sess-3', role: 'guest', displayName: '' },
        },
      };
      const edgeTx = { ...mockTx, inputsList: undefined, outputs: undefined } as any;
      const csv = RoomAuditor.getSettlementCsvData(edgeState, edgeTx, []);

      expect(csv).toContain('Anonymous [Guest] (sess-3)');
      expect(csv).toContain('6.66,Yes,0,0,');
    });

    it('should transform the chronological audit log into a flat CSV', () => {
      const csv = RoomAuditor.getAuditLogCsvData(mockState);
      expect(csv).toContain('Timestamp,Event,User,Detail');
      expect(csv).toContain('"Room Created"');
      expect(csv).toContain('"Bob"');
    });

    it('should inject a forensic metadata header if a valid license token exists on the state', () => {
      const licensedState = { ...mockState, licenseToken: 'srl_mockToken123' };
      const csv = RoomAuditor.getAuditLogCsvData(licensedState as any);
      expect(csv).toContain('# --- SIGNING ROOM FORENSIC AUDIT RECORD ---');
      expect(csv).toContain('# License-Token: srl_mockToken123');
    });

    it('should inject descriptor checksum and first receive address metadata in audit log CSV for descriptor rooms', () => {
      const mockAddr = 'bc1qmockfirstreceiveaddress000000000000000000';
      const deriveSpy = vi
        .spyOn(DescriptorUtils, 'deriveFirstReceiveAddress')
        .mockReturnValueOnce(mockAddr);

      const licensedDescriptorState = {
        ...mockDescriptorState,
        licenseToken: 'srl_descToken999',
      };
      const csv = RoomAuditor.getAuditLogCsvData(licensedDescriptorState as any);
      expect(csv).toContain('# Room Type: descriptor');
      expect(csv).toContain(`# Descriptor Checksum: #${builtCanonical.checksum}`);
      expect(csv).toContain(`# First Receive Address (/0/0): ${mockAddr}`);
      expect(csv).not.toContain('# Final TxId:');

      // Also cover pending descriptor checksum branch
      const pendingLicensed = {
        ...licensedDescriptorState,
        canonicalDescriptor: undefined,
        descriptor: undefined,
      };
      const pendingCsv = RoomAuditor.getAuditLogCsvData(pendingLicensed as any);
      expect(pendingCsv).toContain('# Descriptor Checksum: Pending');
      expect(pendingCsv).not.toContain('# First Receive Address (/0/0):');

      deriveSpy.mockRestore();
    });

    it('should handle missing audit logs and details gracefully', () => {
      const emptyState = {
        ...mockState,
        auditLog: undefined,
      };
      const csv = RoomAuditor.getAuditLogCsvData(emptyState as any);

      expect(csv.split('\n').length).toBe(2);
    });

    it('should extract a valid license token from an exported CSV header', () => {
      const mockCsv = `# --- SIGNING ROOM FORENSIC AUDIT RECORD ---\n# License-Token: srl_test123\nTimestamp,Event`;
      const token = RoomAuditor.extractLicenseTokenFromCsv(mockCsv);
      expect(token).toBe('srl_test123');
    });

    it('should return null if no token is present in the CSV header', () => {
      const mockCsv = `# --- SIGNING ROOM FORENSIC AUDIT RECORD ---\nTimestamp,Event`;
      const token = RoomAuditor.extractLicenseTokenFromCsv(mockCsv);
      expect(token).toBeNull();
    });

    it('should generate a valid URI-encoded data string for direct browser downloads', () => {
      const uri = RoomAuditor.getEncodedCsvData(mockState, mockTx, mockSigners);
      expect(uri).toMatch(/^data:text\/csv;charset=utf-8,.+/);
      expect(uri).toContain('room-123');
    });
  });

  describe('Descriptor CSV Generation', () => {
    it('should format descriptor room metadata, quorum, checksum, cosigners, and attestation status', () => {
      const csv = RoomAuditor.getDescriptorCsvData(mockDescriptorState);
      expect(csv).toContain(
        'Date,Room ID,Network,Script Type,Quorum,Checksum,First Receive Address (/0/0),Canonical Descriptor,Cosigners,Witnesses,Status',
      );
      expect(csv).toContain('mainnet'); // bitcoin -> mainnet normalization
      expect(csv).toContain('wsh-sortedmulti');
      expect(csv).toContain('2-of-2');
      expect(csv).toContain(`#${builtCanonical.checksum}`);
      expect(csv).toContain('Cold Storage [aabbccdd](Attested)');
      expect(csv).toContain('eeff0011(Pending)');
      expect(csv).toContain('Alice [Coordinator] (sess-1)');
      expect(csv).toContain('Awaiting Attestations (1/2)');
    });

    it('should include the derived first receive address (/0/0) in CSV and fall back to N/A when unavailable', () => {
      const mockAddr = 'bc1qmockfirstreceiveaddress000000000000000000';
      const deriveSpy = vi
        .spyOn(DescriptorUtils, 'deriveFirstReceiveAddress')
        .mockReturnValueOnce(mockAddr)
        .mockReturnValueOnce(null);

      const csvWithAddr = RoomAuditor.getDescriptorCsvData(mockDescriptorState);
      expect(csvWithAddr).toContain(mockAddr);

      const csvWithoutAddr = RoomAuditor.getDescriptorCsvData(mockDescriptorState);
      expect(csvWithoutAddr).toContain(',N/A,');

      deriveSpy.mockRestore();
    });

    it('should report Verified & Ready once all cosigners have attested', () => {
      const fullyAttestedState: RoomState = {
        ...mockDescriptorState,
        attestations: {
          ...mockDescriptorState.attestations,
          eeff0011: {
            fingerprint: 'eeff0011',
            canonicalChecksum: builtCanonical.checksum,
            verifiedAt: 1672531400000,
          },
        },
      };

      const csv = RoomAuditor.getDescriptorCsvData(fullyAttestedState);
      expect(csv).toContain('Verified & Ready');
    });

    it('should handle custom script type, pending descriptor, and Awaiting Descriptor Publish status', () => {
      const awaitingPublishState: RoomState = {
        ...mockDescriptorState,
        descriptor: undefined,
        canonicalDescriptor: undefined,
        attestations: undefined,
        participants: {
          'sess-9': { id: 'sess-9', role: 'guest', displayName: '' },
        },
        descriptorPolicy: {
          scriptType: 'custom',
          threshold: 0,
          totalCosigners: 2,
        },
      };

      const csv = RoomAuditor.getDescriptorCsvData(awaitingPublishState);
      expect(csv).toContain('Custom (2 Keys)');
      expect(csv).toContain('Pending');
      expect(csv).toContain('Awaiting Descriptor Publish');
      expect(csv).toContain('Anonymous [Guest] (sess-9)');
    });

    it('should handle Collecting Keys status and missing optional fields', () => {
      const collectingState: any = {
        roomType: 'descriptor',
        roomId: '',
        roomName: 'Line\nBreak,Name',
        network: undefined,
        createdAt: 0,
        isLocked: false,
        protocolVersion: '2.0.0',
        psbt: '',
        signatures: [],
        connectedCount: 1,
        expiresAt: 0,
        auditLog: [],
        signerLabels: {},
        addressLabels: {},
        whitelist: [],
        descriptor: '',
        descriptorPolicy: {
          scriptType: 'wsh-sortedmulti',
          threshold: 0, // triggers || 2 fallback
          totalCosigners: 3,
        },
        keyOrigins: {
          aabbccdd: key1,
        },
      };

      const csv = RoomAuditor.getDescriptorCsvData(collectingState);
      expect(csv).toContain('unknown');
      expect(csv).toContain('mainnet');
      expect(csv).toContain('2-of-3');
      expect(csv).toContain('Collecting Keys (1/3)');
    });
  });

  describe('PDF Report Generation (jsPDF Interfacing)', () => {
    it('should default to Community Edition rendering when no license is provided', async () => {
      const mockDoc = createMockDoc();
      await RoomAuditor.generateAuditPdf(mockDoc, mockState, mockTx, mockSigners, null);

      expect(mockDoc.text).toHaveBeenCalledWith('SigningRoom.io (Community Edition)', 20, 20);
      expect(mockDoc.text).toHaveBeenCalledWith(
        'Community Edition (Unlicensed Node)',
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('VALID (Community Edition)'),
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        'SIGNING ROOM COMMUNITY EDITION — UNVERIFIED NODE',
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('Generated on an unlicensed community node'),
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
    });

    it('should dynamically split and highlight address prefixes and checksums in the PDF verification sections', async () => {
      const mockDoc = createMockDoc();
      const testTx = {
        ...mockTx,
        inputsList: [
          {
            address: 'bc1qtestaddress123456',
            amount: 50000,
            txId: 'tx',
            vout: 0,
            scriptType: 'P2WPKH',
            sequence: 0,
            isRbfEnabled: false,
          },
        ],
        outputs: [],
      };

      await RoomAuditor.generateAuditPdf(mockDoc, mockState, testTx, mockSigners, null);

      expect(mockDoc.text).toHaveBeenCalledWith('bc1q', 20, expect.any(Number));
      expect(mockDoc.text).toHaveBeenCalledWith('testaddress', 70.5, expect.any(Number));
      expect(mockDoc.text).toHaveBeenCalledWith('123456', 121, expect.any(Number));
    });

    it('should render the highlighted First Receive Address (/0/0) in Descriptor Room PDFs when derivable', async () => {
      const mockDoc = createMockDoc();
      const mockAddr = 'bc1qfirstaddr123456';
      const deriveSpy = vi
        .spyOn(DescriptorUtils, 'deriveFirstReceiveAddress')
        .mockReturnValueOnce(mockAddr);

      await RoomAuditor.generateAuditPdf(mockDoc, mockDescriptorState, null, [], null);

      expect(mockDoc.text).toHaveBeenCalledWith(
        'First Receive Address (/0/0):',
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith('bc1q', 20, expect.any(Number));
      expect(mockDoc.text).toHaveBeenCalledWith('firstaddr', 70.5, expect.any(Number));
      expect(mockDoc.text).toHaveBeenCalledWith('123456', 121, expect.any(Number));

      deriveSpy.mockRestore();
    });

    it('should correctly format and render an Enterprise license with an expiration countdown', async () => {
      const mockDoc = createMockDoc();
      const mockExpiry = Date.now() + 5 * 24 * 60 * 60 * 1000; // 5 days from now

      const options = {
        license: {
          tier: 'ENTERPRISE',
          isValid: true,
          payload: {
            licensee: 'Acme Corp',
            registration: '12345',
            registeredOffice: 'London, UK',
            expiresAt: mockExpiry,
          },
          rawToken: 'srl_mockToken123',
        } as any,
      };

      await RoomAuditor.generateAuditPdf(mockDoc, mockState, mockTx, mockSigners, null, options);

      expect(mockDoc.text).toHaveBeenCalledWith(
        'Enterprise Edition — Acme Corp',
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.setTextColor).toHaveBeenCalledWith(16, 185, 129); // Green status
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('VALID (5 Days Remaining)'),
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('© 2026 Acme Corp (No. 12345) • London, UK'),
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        'License Token:',
        expect.any(Number),
        expect.any(Number),
      );
    });

    it('should render an Expired Enterprise license in Red', async () => {
      const mockDoc = createMockDoc();
      const options = {
        license: {
          tier: 'ENTERPRISE',
          isValid: false,
          payload: { licensee: 'Acme Corp', expiresAt: 1000 }, // Expired timestamp
        } as any,
      };

      await RoomAuditor.generateAuditPdf(mockDoc, mockState, mockTx, mockSigners, null, options);

      expect(mockDoc.setTextColor).toHaveBeenCalledWith(220, 38, 38); // Red status
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('INVALID (Expired)'),
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        'SIGNING ROOM COMMUNITY EDITION — UNVERIFIED NODE',
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
    });

    it('should apply the subtle Public Good watermark and footer when licensed appropriately', async () => {
      const mockDoc = createMockDoc();
      const options = {
        license: {
          tier: 'PUBLIC_GOOD',
          isValid: true,
          payload: { expiresAt: 0 }, // Perpetual
        } as any,
      };

      await RoomAuditor.generateAuditPdf(mockDoc, mockState, mockTx, mockSigners, null, options);

      expect(mockDoc.text).toHaveBeenCalledWith(
        'Public Good Coordinator (signingroom.io)',
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('VALID (Perpetual)'),
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        'SigningRoom.io',
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining(
          'Operated by Stateless Research Ltd (UK Co. 16990515) • For commercial licensing',
        ),
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
    });

    it('should degrade watermark opacity fallback if GState is not supported by jsPDF instance', async () => {
      const mockDoc = createMockDoc();
      vi.spyOn(mockDoc as any, 'saveGraphicsState').mockImplementationOnce(() => {
        throw new Error('GState not supported');
      });

      await RoomAuditor.generateAuditPdf(mockDoc, mockState, mockTx, mockSigners, null);

      expect(mockDoc.setTextColor).toHaveBeenCalledWith(245, 220, 220); // Fallback color
    });

    it('should successfully append data to the jsPDF document and generate a filename', async () => {
      const mockDoc = createMockDoc();
      const { doc, filename } = await RoomAuditor.generateAuditPdf(
        mockDoc,
        mockState,
        mockTx,
        mockSigners,
        mockState.finalTxHex!,
      );

      expect(doc.text).toHaveBeenCalledWith('SigningRoom.io (Community Edition)', 20, 20);
      expect(doc.text).toHaveBeenCalledWith(
        expect.stringContaining('Room ID:'),
        20,
        expect.any(Number),
      );
      expect(doc.text).toHaveBeenCalledWith(
        expect.stringContaining('Active'),
        expect.any(Number),
        expect.any(Number),
      );
      expect(doc.text).toHaveBeenCalledWith('Settlement Details:', 20, expect.any(Number));
      expect(doc.text).toHaveBeenCalledWith(
        expect.stringContaining('Size: 150 vB'),
        145,
        expect.any(Number),
      );
      expect(doc.text).toHaveBeenCalledWith(
        expect.stringContaining('Temporal Constraints (Timelocks)'),
        20,
        expect.any(Number),
      );
      expect(filename).toMatch(/SigningRoom_COMMUNITY_Audit_.*_Room-room-123_Tx-txid-123.pdf/);
    });

    it('should render Descriptor Room PDF without Whitelist Enforcement and include canonical descriptor and cosigner manifest', async () => {
      const mockDoc = createMockDoc();
      const { filename } = await RoomAuditor.generateAuditPdf(
        mockDoc,
        mockDescriptorState,
        null,
        [],
        null,
      );

      // Whitelist Enforcement should NOT be printed for descriptor rooms
      expect(mockDoc.text).not.toHaveBeenCalledWith(
        'Whitelist Enforcement:',
        expect.any(Number),
        expect.any(Number),
      );

      // Descriptor integrity seal text
      expect(mockDoc.text).toHaveBeenCalledWith(
        'This anchor mathematically binds the canonical descriptor to the chronological event timeline below.',
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        'Verification formula: SHA256(Audit_Log_CSV_String + Canonical_Descriptor)',
        20,
        expect.any(Number),
      );

      // Canonical Output Descriptor & Cosigner Manifest sections
      expect(mockDoc.text).toHaveBeenCalledWith(
        'Canonical Output Descriptor',
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        `Descriptor Checksum: #${builtCanonical.checksum}`,
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        'Cosigner Manifest & Attestation Record',
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        '1. Cold Storage [aabbccdd]',
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        `ATTESTED (#${builtCanonical.checksum})`,
        190,
        expect.any(Number),
        { align: 'right' },
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        '2. Cosigner [eeff0011]',
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith('PENDING', 190, expect.any(Number), {
        align: 'right',
      });
      expect(filename).toContain(`_Desc-${builtCanonical.checksum}.pdf`);
    });

    it('should render Pending fallback when a Descriptor Room has no descriptor or key origins yet', async () => {
      const mockDoc = createMockDoc();
      const pendingDescState: RoomState = {
        ...mockDescriptorState,
        descriptor: undefined,
        canonicalDescriptor: undefined,
        keyOrigins: undefined,
        attestations: undefined,
      };

      const { filename } = await RoomAuditor.generateAuditPdf(
        mockDoc,
        pendingDescState,
        null,
        [],
        null,
      );

      expect(mockDoc.text).toHaveBeenCalledWith(
        'Descriptor Checksum: None',
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        'No key origins registered.',
        20,
        expect.any(Number),
      );
      expect(filename).toContain('_Desc-Pending.pdf');
    });

    it('should safely render default fallbacks when optional state properties are undefined', async () => {
      const mockDoc = createMockDoc();
      const undefinedState: any = {
        ...mockState,
        network: undefined,
        whitelist: undefined,
        participants: undefined,
        auditLog: undefined,
        isLocked: true,
      };

      await RoomAuditor.generateAuditPdf(mockDoc, undefinedState, null, [], null);

      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('BITCOIN'),
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('LOCKED (Secure)'),
        expect.any(Number),
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('Disabled'),
        expect.any(Number),
        expect.any(Number),
      );
    });

    it('should accurately color-code inputs and outputs based on whitelist and change status', async () => {
      const mockDoc = createMockDoc();

      const whitelistedInputTx = {
        ...mockTx,
        inputsList: [
          {
            address: 'tb1qmockaddress',
            amount: 50000000,
            txId: 'old-tx',
            vout: 0,
            scriptType: 'P2TR',
            sequence: 0,
            isRbfEnabled: false,
          },
        ],
      };
      await RoomAuditor.generateAuditPdf(mockDoc, mockState, whitelistedInputTx, mockSigners, null);
      expect(mockDoc.text).toHaveBeenCalledWith('VERIFIED SOURCE', 150, expect.any(Number));

      const emptyWhitelistState = { ...mockState, whitelist: [] };
      await RoomAuditor.generateAuditPdf(mockDoc, emptyWhitelistState, mockTx, mockSigners, null);
      expect(mockDoc.text).toHaveBeenCalledWith('NO WHITELIST', 150, expect.any(Number));

      await RoomAuditor.generateAuditPdf(mockDoc, mockState, mockTx, mockSigners, null);
      expect(mockDoc.text).toHaveBeenCalledWith('UNVERIFIED', 150, expect.any(Number));
      expect(mockDoc.text).toHaveBeenCalledWith('VERIFIED DESTINATION', 150, expect.any(Number));
      expect(mockDoc.text).toHaveBeenCalledWith('CHANGE (VERIFIED)', 150, expect.any(Number));
    });

    it('should wrap text for log details using splitTextToSize', async () => {
      const mockDoc = createMockDoc();
      const longLogState = {
        ...mockState,
        auditLog: [
          {
            timestamp: 1000,
            event: 'Test',
            user: 'System',
            detail: 'This detail is explicitly longer than thirty characters.',
          },
        ],
      };

      await RoomAuditor.generateAuditPdf(mockDoc, longLogState, mockTx, mockSigners, null);

      expect(mockDoc.splitTextToSize).toHaveBeenCalledWith(
        'This detail is explicitly longer than thirty characters.',
        60,
      );
    });

    it('should handle falsy values in audit logs safely', async () => {
      const mockDoc = createMockDoc();
      const badLogState: any = {
        ...mockState,
        auditLog: [null, { timestamp: 0, event: '', user: '' }],
      };

      await RoomAuditor.generateAuditPdf(mockDoc, badLogState, mockTx, mockSigners, null);

      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('System Event'),
        65,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        expect.stringContaining('--:--'),
        20,
        expect.any(Number),
      );
    });

    it('should format unlabeled signers with their raw fingerprint', async () => {
      const mockDoc = createMockDoc();
      const unlabeledState = { ...mockState, signerLabels: {} };
      const rawSigner = [{ fingerprint: '99887766', signed: false, derivationPaths: [] }];

      await RoomAuditor.generateAuditPdf(mockDoc, unlabeledState, mockTx, rawSigner, null);
      expect(mockDoc.text).toHaveBeenCalledWith('1. Fingerprint: 99887766', 20, expect.any(Number));
    });

    it('should correctly format full explorer links across networks', async () => {
      const mockDoc = createMockDoc();
      const options = { explorerBaseUrl: 'https://mempool.space/' };

      await RoomAuditor.generateAuditPdf(
        mockDoc,
        { ...mockState, network: 'bitcoin' },
        mockTx,
        mockSigners,
        null,
        options,
      );
      expect(mockDoc.textWithLink).toHaveBeenCalledWith(
        expect.stringContaining('https://mempool.space/tx/txid-12345'),
        20,
        expect.any(Number),
        expect.any(Object),
      );

      // Testnet
      await RoomAuditor.generateAuditPdf(mockDoc, mockState, mockTx, mockSigners, null, options);
      expect(mockDoc.textWithLink).toHaveBeenCalledWith(
        expect.stringContaining('https://mempool.space/testnet/tx/txid-12345'),
        20,
        expect.any(Number),
        expect.any(Object),
      );

      // Signet
      await RoomAuditor.generateAuditPdf(
        mockDoc,
        { ...mockState, network: 'signet' },
        mockTx,
        mockSigners,
        null,
        options,
      );
      expect(mockDoc.textWithLink).toHaveBeenCalledWith(
        expect.stringContaining('https://mempool.space/signet/tx/txid-12345'),
        20,
        expect.any(Number),
        expect.any(Object),
      );
    });

    it('should apply custom whitelabel branding and logo when provided in options', async () => {
      const mockDoc = createMockDoc();
      const options = {
        isWhitelabel: true,
        brandName: 'Acme Corp Vault',
        brandColor: [220, 38, 38] as [number, number, number],
        logoDataUrl: 'data:image/png;base64,mockBase64DataString',
        license: {
          tier: 'ENTERPRISE',
          isValid: true,
          payload: { licensee: 'Acme Corp', expiresAt: 0 },
        } as any,
      };

      const { filename } = await RoomAuditor.generateAuditPdf(
        mockDoc,
        mockState,
        mockTx,
        mockSigners,
        mockState.finalTxHex!,
        options,
      );

      expect(mockDoc.setTextColor).toHaveBeenCalledWith(220, 38, 38);
      expect(mockDoc.text).toHaveBeenCalledWith('Acme Corp Vault', expect.any(Number), 20);
      expect(filename).toContain('AcmeCorpVault_Audit_');
    });

    it('should correctly format structured derivation path objects with fingerprints in inputs and outputs', async () => {
      const mockDoc = createMockDoc();
      const derivedTx = {
        ...mockTx,
        inputsList: [
          {
            address: 'tb1qinput',
            amount: 50001000,
            txId: 'old-tx',
            vout: 0,
            scriptType: 'P2TR',
            sequence: 0,
            isRbfEnabled: false,
            derivationPaths: [{ path: "m/86'/1'/0'/0/0", fingerprints: ['aabbccdd'] }],
          },
        ],
        outputs: [
          {
            address: 'tb1qmockaddress',
            amount: 40000000,
            isChange: false,
            scriptType: 'P2TR',
            derivationPaths: [
              { path: "m/86'/1'/0'/1/0", fingerprints: ['aabbccdd', 'eeff0011'] },
            ],
          },
        ],
      };

      await RoomAuditor.generateAuditPdf(mockDoc, mockState, derivedTx, mockSigners, null);

      expect(mockDoc.text).toHaveBeenCalledWith(
        ["Derivation Path: m/86'/1'/0'/0/0 [Fingerprints: aabbccdd]"],
        20,
        expect.any(Number),
      );
      expect(mockDoc.text).toHaveBeenCalledWith(
        ["Derivation Path: m/86'/1'/0'/1/0 [Fingerprints: aabbccdd, eeff0011]"],
        20,
        expect.any(Number),
      );
    });

    it('should format labeled signers with their custom label and fingerprint', async () => {
      const mockDoc = createMockDoc();
      const labeledState = {
        ...mockState,
        signerLabels: { eeff0011: 'Alice Hardware' },
      };
      const signers: SignerStatus[] = [
        { fingerprint: 'eeff0011', signed: true, derivationPaths: [] },
      ];

      await RoomAuditor.generateAuditPdf(mockDoc, labeledState, mockTx, signers, null);
      expect(mockDoc.text).toHaveBeenCalledWith(
        '1. Alice Hardware (Fingerprint: eeff0011)',
        20,
        expect.any(Number),
      );
    });

    it('should format input and output derivation paths without fingerprints safely when fingerprints array is empty', async () => {
      const mockDoc = createMockDoc();
      const derivedTx = {
        ...mockTx,
        inputsList: [
          {
            address: 'tb1qinput',
            amount: 50001000,
            txId: 'old-tx',
            vout: 0,
            scriptType: 'P2TR',
            sequence: 0,
            isRbfEnabled: false,
            derivationPaths: [{ path: "m/86'/1'/0'/0/0", fingerprints: [] }],
          },
        ],
        outputs: [
          {
            address: 'tb1qmockaddress',
            amount: 40000000,
            isChange: false,
            scriptType: 'P2TR',
            derivationPaths: [{ path: "m/86'/1'/0'/1/0", fingerprints: [] }],
          },
        ],
      };

      await RoomAuditor.generateAuditPdf(mockDoc, mockState, derivedTx, mockSigners, null);

      expect(mockDoc.text).toHaveBeenCalledWith(
        ["Derivation Path: m/86'/1'/0'/0/0 "],
        20,
        expect.any(Number),
      );
    });
  });

  describe('Cryptographic Integrity Anchoring', () => {
    it('should calculate a deterministic SHA-256 anchor based on state and hex', async () => {
      const anchor = await RoomAuditor.calculateForensicAnchor(
        mockState.auditLog!,
        mockState.finalTxHex!,
      );
      expect(anchor).toBeDefined();
      expect(typeof anchor).toBe('string');
      expect(anchor.length).toBe(64);
    });

    it('should verify a valid anchor successfully', async () => {
      const anchor = await RoomAuditor.calculateForensicAnchor(
        mockState.auditLog!,
        mockState.finalTxHex!,
      );
      const result = await RoomAuditor.verifyRoomIntegrity(mockState, anchor);

      expect(result.isValid).toBe(true);
      expect(result.anchor).toBe(anchor);
    });

    it('should anchor and verify Descriptor Room state against the canonical descriptor', async () => {
      const report = await RoomAuditor.getIntegrityReport(mockDescriptorState);
      expect(report.anchor).toHaveLength(64);

      const validCheck = await RoomAuditor.verifyRoomIntegrity(mockDescriptorState, report.anchor);
      expect(validCheck.isValid).toBe(true);

      // Fallback to state.descriptor when canonicalDescriptor is absent
      const fallbackDescState: RoomState = {
        ...mockDescriptorState,
        canonicalDescriptor: undefined,
      };
      const fallbackCheck = await RoomAuditor.verifyRoomIntegrity(fallbackDescState, report.anchor);
      expect(fallbackCheck.isValid).toBe(true);

      // Throw when descriptor room has no descriptor published yet
      const unfinalizedDescState: RoomState = {
        ...mockDescriptorState,
        canonicalDescriptor: undefined,
        descriptor: undefined,
      };
      await expect(RoomAuditor.getIntegrityReport(unfinalizedDescState)).rejects.toThrow(
        'Room not finalized',
      );
    });

    it('should fail verification if the expected anchor mismatches the calculated one', async () => {
      const result = await RoomAuditor.verifyRoomIntegrity(mockState, 'bad-anchor-123');
      expect(result.isValid).toBe(false);
    });
  });

  describe('Offline Integrity & Token Extraction Edge Cases', () => {
    it('should successfully verify offline integrity with a valid CSV string', async () => {
      const mockTimestamp = mockState.auditLog![0].timestamp;
      const isoTime = new Date(mockTimestamp).toISOString();

      const mockCsv = `# --- SIGNING ROOM FORENSIC AUDIT RECORD ---\nTimestamp,Event,User,Detail\n${isoTime},"Room Created","System","Init"`;
      const finalHex = '01000000mockhex';

      const expectedAnchor = await RoomAuditor.calculateForensicAnchor(
        [mockState.auditLog![0]],
        finalHex,
      );

      const result = await RoomAuditor.verifyOfflineIntegrity(mockCsv, finalHex, expectedAnchor);
      expect(result.isValid).toBe(true);
      expect(result.anchor).toBe(expectedAnchor);
    });

    it('should return invalid status during offline verification if the anchor mismatches', async () => {
      const mockCsv = `# --- SIGNING ROOM FORENSIC AUDIT RECORD ---\nTimestamp,Event,User,Detail\n2023-01-01T00:00:00.000Z,Room Created,System,Init`;
      const result = await RoomAuditor.verifyOfflineIntegrity(mockCsv, 'wronghex', 'badanchor');
      expect(result.isValid).toBe(false);
    });

    it('should throw an error when attempting to get an integrity report or verify integrity on unfinalized rooms', async () => {
      const unfinalizedState = { ...mockState, finalTxHex: undefined, auditLog: undefined };

      await expect(RoomAuditor.verifyRoomIntegrity(unfinalizedState as any, 'anchor')).rejects.toThrow(
        'Room not finalized or audit log missing',
      );

      await expect(RoomAuditor.getIntegrityReport(unfinalizedState as any)).rejects.toThrow(
        'Room not finalized',
      );
    });

    it('should return null when extracting a license token from an empty or null CSV string', () => {
      expect(RoomAuditor.extractLicenseTokenFromCsv('')).toBeNull();
      expect(RoomAuditor.extractLicenseTokenFromCsv(null as any)).toBeNull();
    });
  });
});