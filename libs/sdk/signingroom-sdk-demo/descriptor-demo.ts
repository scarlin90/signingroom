import * as readline from 'readline';
import { SigningRoomClient, DescriptorUtils } from '@signing-room/sdk';
import type { DescriptorScriptType, KeyOriginRecord } from '@signing-room/sdk';

const API_URL = 'http://localhost:8080';
const UI_APP_URL = 'http://localhost:8080';

const COMMUNITY_TOKEN =
  'srl_0DGPSeBK6w99XjmrwvdFBbfIC6XH-_czfymlxEgguusg5mb9tpEmNfuPBZdNSittYGuQiei1jvD67XKdxUYuVkdCgQEBAwAAAAAAAAAAAAAAAaFTwDzFASoeU2lnbmluZyBSb29tIENvbW11bml0eSBFZGl0aW9uAAAA';

// Sample Signet/Testnet key-origin expressions (BIP-48 / BIP-86 style)
const ALICE_KEY_EXPR =
  "[a1b2c3d4/48h/1h/0h/2h]tpubDF2rnouQaaYrXF4noGTv6rQYmx87cQ4GrUdhpvXkhtChwQPbdGTi8GA88NUaSrwZBwNsAWCbgCqAHiLuvccaJQwyKSQSXBTspJJzmWvZUPh";
const BOB_KEY_EXPR =
  "[b2c3d4e5/48h/1h/0h/2h]tpubDFH9dgzveyD8zTbPUFuVYgvHouyN2nUbCRsxJiFXk8vF4m24G4mS6tK4M3aF3yP8qW1zR7xN5vT9cB2kL6pQ8wE3rD1fG4hJ7kM9nP2qR5s";
const CHARLIE_KEY_EXPR =
  "[c3d4e5f6/48h/1h/0h/2h]tpubDG11k3m8v2p9x7q4r6s8t0w2y4z6a8c0e2g4i6k8m0o2q4s6u8w0y2a4c6e8g0i2k4m6o8q0s2u4w6y8a0c2e4g6i8k0m2o4q6s8u0w2y4a";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

const wait = (stepName: string): Promise<void> =>
  new Promise((resolve) => {
    rl.question(`\n[ Press ENTER to execute: ${stepName} ] > `, () => resolve());
  });

const printHeader = (title: string) => {
  console.log('\n=========================================================');
  console.log(` ${title.toUpperCase()}`);
  console.log('=========================================================');
};

async function runDescriptorDemo() {
  console.clear();
  printHeader('Signing Room SDK - Descriptor Room (Multisig Wallet Setup) Demo');
  console.log(`Target Relayer API: ${API_URL}`);

  // ==========================================
  // PHASE 1: Descriptor Room Creation
  // ==========================================
  await wait('1. Create Descriptor Room & Register RBAC Roles (Coordinator)');
  printHeader('Phase 1: Descriptor Room Creation');

  const coordinatorClient = new SigningRoomClient({
    apiUrl: API_URL,
    licenseToken: COMMUNITY_TOKEN,
  });

  const roomInfo = await coordinatorClient.createDescriptorRoomAndJoin(
    'signet',
    'Treasury 2-of-3 Wallet Setup',
  );

  console.log('Room ID:              ', roomInfo.roomId);
  console.log('Room Type:            ', coordinatorClient.getRoomState()?.roomType);
  console.log('Encryption Key:       ', roomInfo.encryptionKey);

  await coordinatorClient.setDisplayName('Coordinator (Ops)');
  await sleep(1200);

  const signerRole = await coordinatorClient.generateAndRegisterRole({
    canUploadSignature: true,
    canExportPsbt: true,
    canExportAudit: false,
    canViewDetails: true,
    canViewSigners: true,
    canShareSession: false,
  });

  const observerRole = await coordinatorClient.generateAndRegisterRole({
    canUploadSignature: false,
    canExportPsbt: false,
    canExportAudit: true,
    canViewDetails: true,
    canViewSigners: true,
    canShareSession: false,
  });

  console.log(`\nWatch Link: ${coordinatorClient.getRoomLink(UI_APP_URL, true, roomInfo.defaultRoleToken)}`);

  // ==========================================
  // PHASE 2: Participants Join
  // ==========================================
  await wait('2. Participants Join (Alice, Bob, Charlie & Observer Dave)');
  printHeader('Phase 2: Participant Entry');

  const aliceClient = new SigningRoomClient({ apiUrl: API_URL });
  await aliceClient.joinRoom(roomInfo.roomId, roomInfo.encryptionKey, signerRole);
  await aliceClient.setDisplayName('Alice (Coldcard)');

  const bobClient = new SigningRoomClient({ apiUrl: API_URL });
  await bobClient.joinRoom(roomInfo.roomId, roomInfo.encryptionKey, signerRole);
  await bobClient.setDisplayName('Bob (BitBox02)');

  const charlieClient = new SigningRoomClient({ apiUrl: API_URL });
  await charlieClient.joinRoom(roomInfo.roomId, roomInfo.encryptionKey, signerRole);
  await charlieClient.setDisplayName('Charlie (Jade)');

  const daveClient = new SigningRoomClient({ apiUrl: API_URL });
  await daveClient.joinRoom(roomInfo.roomId, roomInfo.encryptionKey, observerRole);
  await daveClient.setDisplayName('Dave (Auditor / Observer)');

  console.log('-> All 4 participants joined the Descriptor Room.');

  // ==========================================
  // PHASE 3: Key-Origin Collection + RBAC Check
  // ==========================================
  await wait('3. Collect Key Origins (xpubs) & Verify Observer RBAC Block');
  printHeader('Phase 3: Key-Origin Collection');

  coordinatorClient.onEvent('KEY_ORIGIN_RECEIVED').subscribe((e) => {
    console.log(
      `   [Event] Key origin received from FP ${e.payload.fingerprint} (${e.payload.keyOriginsCount}/3)`,
    );
  });

  const aliceRecord = DescriptorUtils.parseKeyOrigin(ALICE_KEY_EXPR)!;
  const bobRecord = DescriptorUtils.parseKeyOrigin(BOB_KEY_EXPR)!;
  const charlieRecord = DescriptorUtils.parseKeyOrigin(CHARLIE_KEY_EXPR)!;

  await aliceClient.uploadKeyOrigin({ ...aliceRecord, label: 'Alice Coldcard' });
  await bobClient.uploadKeyOrigin({ ...bobRecord, label: 'Bob BitBox02' });
  await charlieClient.uploadKeyOrigin({ ...charlieRecord, label: 'Charlie Jade' });

  console.log('\n-> Testing RBAC: Observer Dave attempting to upload a key origin...');
  await new Promise<void>((resolve) => {
    daveClient.relay.events.on('ERROR_POLICY_VIOLATION').subscribe((event) => {
      console.log(`   [Caught RBAC Error] ${event.payload?.message}`);
      resolve();
    });
    daveClient.uploadKeyOrigin({ ...aliceRecord, fingerprint: 'deadbeef' }).catch(() => {});
  });

  // ==========================================
  // PHASE 4: Build & Test All Descriptor Types
  // ==========================================
  await wait('4. Build & Verify Legacy, Nested SegWit, Native SegWit, and Taproot Descriptors');
  printHeader('Phase 4: Multi-Script Descriptor Generation & Republish Reset');

  const collectedRecords: KeyOriginRecord[] = Object.values(
    coordinatorClient.getRoomState()?.keyOrigins || {},
  );

  const scriptMatrix: { name: string; type: DescriptorScriptType; threshold: number }[] = [
    { name: 'Legacy (P2SH)', type: 'sh-sortedmulti', threshold: 2 },
    { name: 'Nested SegWit (P2SH-P2WSH)', type: 'sh-wsh-sortedmulti', threshold: 2 },
    { name: 'Native SegWit (P2WSH)', type: 'wsh-sortedmulti', threshold: 2 },
    { name: 'Taproot MuSig2 (P2TR)', type: 'tr-musig', threshold: 3 },
  ];

  const builtDescriptors: Record<string, { canonicalDescriptor: string; checksum: string }> = {};

  for (const item of scriptMatrix) {
    const built = DescriptorUtils.buildCanonicalDescriptor(
      item.threshold,
      collectedRecords,
      item.type,
    );
    const checksumValid = DescriptorUtils.verifyChecksum(built.canonicalDescriptor);
    builtDescriptors[item.type] = built;

    console.log(`\n[${item.name}]`);
    console.log(`   Checksum:   #${built.checksum} (Valid: ${checksumValid})`);
    console.log(`   Descriptor: ${built.canonicalDescriptor.slice(0, 72)}...#${built.checksum}`);
  }

  // Publish Native SegWit first, have Alice attest, then republish Taproot to verify reset
  const segwit = builtDescriptors['wsh-sortedmulti'];
  console.log('\n-> Coordinator publishing Native SegWit (wsh) descriptor...');
  await coordinatorClient.publishDescriptor(segwit.canonicalDescriptor, segwit.canonicalDescriptor);

  console.log('-> Alice attesting to Native SegWit descriptor...');
  await aliceClient.attestDescriptor(aliceRecord.fingerprint, segwit.checksum, 'Verified on Coldcard');
  console.log(
    `   Attestations before republish: ${coordinatorClient.getDescriptorProgress().attestationsCount}`,
  );

  const taproot = builtDescriptors['tr-musig'];
  console.log('\n-> Coordinator revising policy -> publishing Taproot MuSig2 descriptor...');
  await coordinatorClient.publishDescriptor(taproot.canonicalDescriptor, taproot.canonicalDescriptor);
  console.log(
    `   Attestations after republish (should reset to 0): ${coordinatorClient.getDescriptorProgress().attestationsCount}`,
  );

  // ==========================================
  // PHASE 5: Local Verification & Full Attestation
  // ==========================================
  await wait('5. Local Verification & Signer Attestation (3/3)');
  printHeader('Phase 5: Local Verification & Attestation');

  coordinatorClient.onEvent('DESCRIPTOR_ATTESTED').subscribe((e) => {
    console.log(
      `   [Event] Attestation recorded for FP ${e.payload.fingerprint} (#${e.payload.attestation.canonicalChecksum})`,
    );
  });

  const signers = [
    { name: 'Alice', client: aliceClient, record: aliceRecord },
    { name: 'Bob', client: bobClient, record: bobRecord },
    { name: 'Charlie', client: charlieClient, record: charlieRecord },
  ];

  for (const s of signers) {
    const published = s.client.getRoomState()?.canonicalDescriptor || '';
    const isPresent = DescriptorUtils.verifyKeyInDescriptor(published, s.record);
    if (!isPresent) {
      throw new Error(`${s.name} failed local descriptor verification!`);
    }
    console.log(`-> ${s.name} verified own key [${s.record.fingerprint}] in canonical descriptor.`);
    await s.client.attestDescriptor(s.record.fingerprint, undefined, `Verified by ${s.name}`);
  }

  const progress = coordinatorClient.getDescriptorProgress();
  console.log('\nFinal Descriptor Progress:', progress);

  // ==========================================
  // PHASE 6: Audit Log & Teardown
  // ==========================================
  await wait('6. Export Audit Log CSV & Close Room');
  printHeader('Phase 6: Audit Trail & Teardown');

  console.log(coordinatorClient.getAuditLogCsv());

  await coordinatorClient.closeRoom();
  daveClient.disconnect();
  charlieClient.disconnect();
  bobClient.disconnect();
  aliceClient.disconnect();
  coordinatorClient.disconnect();

  printHeader('DESCRIPTOR ROOM SDK DEMO COMPLETE!');
  rl.close();
}

runDescriptorDemo().catch((err) => {
  console.error('\n[Execution Error]:', err);
  rl.close();
});