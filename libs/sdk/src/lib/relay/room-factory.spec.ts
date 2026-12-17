import { describe, it, expect, beforeAll } from 'vitest';
import { RoomFactory } from './room-factory';
import { EncryptionEngine } from '../crypto/encryption-engine';
import { DescriptorPolicy } from '../types/client-events';

describe('RoomFactory', () => {
  let engine: EncryptionEngine;
  const dummyPsbt = 'cHNidGNvbmZpZ3VyYXRpb25kYXRhZXhhbXBsZQ==';
  const dummyDescriptor =
    'wsh(sortedmulti(2,[11111111/48h/1h/0h/2h]tpubD6NzVbkrYhZ4XgiXtGrdW5h1SplitterTest11111111111111111111111111111111111111111111111111111111111111111/<0;1>/*))#abcd1234';

  beforeAll(() => {
    engine = new EncryptionEngine();
  });

  it('should cleanly execute and generate a valid RoomCreationPayload with provided parameters', async () => {
    const payload = await RoomFactory.prepareCreationPayload(
      engine,
      dummyPsbt,
      'testnet',
      'Multisig Signing Room Alpha',
      '2.0.0',
      'musig2',
    );

    // Verify local properties
    expect(payload.localData.roomId).toBeDefined();
    expect(payload.localData.encryptionKey).toHaveLength(44);
    expect(payload.localData.adminSecret).toBeDefined();

    // Verify HTTP network options pass through
    expect(payload.httpPayload.network).toBe('testnet');
    expect(payload.httpPayload.protocolVersion).toBe('2.0.0');
    expect(payload.httpPayload.protocol).toBe('musig2');
    expect(payload.httpPayload.roomId).toBe(payload.localData.roomId);

    // Verify encryption wrappers mask plaintext fields
    expect(payload.httpPayload.encryptedPsbt).not.toBe(dummyPsbt);
    expect(payload.httpPayload.encryptedRoomName).not.toBe('Multisig Signing Room Alpha');

    // Cross-verify decryptability using the room_name AAD binding
    const decryptedName = await engine.decrypt(
      payload.httpPayload.encryptedRoomName,
      payload.localData.encryptionKey,
      `room:${payload.localData.roomId}|field:room_name`,
    );
    expect(decryptedName).toBe('Multisig Signing Room Alpha');
  });

  it('should accurately handle default fallback parameters when parameters are left blank', async () => {
    const payload = await RoomFactory.prepareCreationPayload(engine, dummyPsbt, 'bitcoin');

    // Confirm that structural default parameters are set correctly
    expect(payload.httpPayload.protocolVersion).toBe('1.0.0');

    const decryptedName = await engine.decrypt(
      payload.httpPayload.encryptedRoomName,
      payload.localData.encryptionKey,
      `room:${payload.localData.roomId}|field:room_name`,
    );
    expect(decryptedName).toBe('Untitled Room');
  });

  it('should fall back to fallbackUUID generation when crypto.randomUUID is not available', async () => {
    // Back up native context environment properties
    const originalCrypto = (global as any).crypto;
    const originalRandomUUID = originalCrypto ? originalCrypto.randomUUID : undefined;

    // Clear out the modern target API method to intercept operations
    if (global.crypto) {
      Object.defineProperty(global.crypto, 'randomUUID', {
        value: undefined,
        writable: true,
        configurable: true,
      });
    } else {
      (global as any).crypto = { randomUUID: undefined };
    }

    try {
      const payload = await RoomFactory.prepareCreationPayload(engine, dummyPsbt, 'signet');

      // Confirm UUID structures match standard 36 character canonical formatting layouts
      expect(payload.localData.roomId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(payload.localData.adminSecret).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    } finally {
      // Safely reconstruct the global context space to match the sandbox framework rules
      if (originalCrypto) {
        Object.defineProperty(global.crypto, 'randomUUID', {
          value: originalRandomUUID,
          writable: true,
          configurable: true,
        });
      } else {
        // @ts-ignore
        delete global.crypto;
      }
    }
  });

  it('should prepare a descriptor creation payload with defaults when optional args are omitted', async () => {
    const payload = await RoomFactory.prepareDescriptorCreationPayload(engine, 'signet');

    expect(payload.localData.roomId).toBeDefined();
    expect(payload.localData.encryptionKey).toHaveLength(44);
    expect(payload.localData.adminSecret).toBeDefined();

    expect(payload.httpPayload.roomId).toBe(payload.localData.roomId);
    expect(payload.httpPayload.roomType).toBe('descriptor');
    expect(payload.httpPayload.protocol).toBe('descriptor');
    expect(payload.httpPayload.protocolVersion).toBe('2.0.0');
    expect(payload.httpPayload.network).toBe('signet');
    expect(payload.httpPayload.encryptedPsbt).toBeUndefined();
    expect(payload.httpPayload.encryptedDescriptor).toBeUndefined();
    expect(payload.httpPayload.encryptedDescriptorPolicy).toBeUndefined();

    const decryptedName = await engine.decrypt(
      payload.httpPayload.encryptedRoomName,
      payload.localData.encryptionKey,
      `room:${payload.localData.roomId}|field:room_name`,
    );
    expect(decryptedName).toBe('Untitled Wallet Setup');
  });

  it('should encrypt initialDescriptor and descriptorPolicy with their respective AAD bindings', async () => {
    const policy: DescriptorPolicy = {
      scriptType: 'wsh-sortedmulti',
      threshold: 2,
      totalCosigners: 3,
    };

    const payload = await RoomFactory.prepareDescriptorCreationPayload(
      engine,
      'bitcoin',
      'Treasury Vault Setup',
      '2.1.0',
      dummyDescriptor,
      policy,
    );

    expect(payload.httpPayload.encryptedDescriptor).toBeDefined();
    expect(payload.httpPayload.encryptedDescriptor).not.toBe(dummyDescriptor);
    expect(payload.httpPayload.encryptedDescriptorPolicy).toBeDefined();

    const decryptedDescriptor = await engine.decrypt(
      payload.httpPayload.encryptedDescriptor!,
      payload.localData.encryptionKey,
      `room:${payload.localData.roomId}|field:descriptor`,
    );
    expect(decryptedDescriptor).toBe(dummyDescriptor);

    const decryptedPolicyJson = await engine.decrypt(
      payload.httpPayload.encryptedDescriptorPolicy!,
      payload.localData.encryptionKey,
      `room:${payload.localData.roomId}|field:descriptor_policy`,
    );
    expect(JSON.parse(decryptedPolicyJson)).toEqual(policy);
  });

  it('should fall back to fallbackUUID generation in prepareDescriptorCreationPayload when crypto.randomUUID is unavailable', async () => {
    const originalCrypto = (global as any).crypto;
    const originalRandomUUID = originalCrypto ? originalCrypto.randomUUID : undefined;

    if (global.crypto) {
      Object.defineProperty(global.crypto, 'randomUUID', {
        value: undefined,
        writable: true,
        configurable: true,
      });
    } else {
      (global as any).crypto = { randomUUID: undefined };
    }

    try {
      const payload = await RoomFactory.prepareDescriptorCreationPayload(engine, 'testnet');

      expect(payload.localData.roomId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(payload.localData.adminSecret).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    } finally {
      if (originalCrypto) {
        Object.defineProperty(global.crypto, 'randomUUID', {
          value: originalRandomUUID,
          writable: true,
          configurable: true,
        });
      } else {
        // @ts-ignore
        delete global.crypto;
      }
    }
  });
});