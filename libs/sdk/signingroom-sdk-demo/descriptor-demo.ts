import * as readline from 'readline';
import { SigningRoomClient } from '@signing-room/sdk';
import type { DescriptorScriptType } from '@signing-room/sdk';

const API_URL = 'http://localhost:8080';
const UI_APP_URL = 'http://localhost:8080';

const COMMUNITY_TOKEN =
  'srl_0DGPSeBK6w99XjmrwvdFBbfIC6XH-_czfymlxEgguusg5mb9tpEmNfuPBZdNSittYGuQiei1jvD67XKdxUYuVkdCgQEBAwAAAAAAAAAAAAAAAaFTwDzFASoeU2lnbmluZyBSb29tIENvbW11bml0eSBFZGl0aW9uAAAA';

// Available DescriptorScriptType options:
// - 'wsh-sortedmulti'    : Native SegWit (P2WSH) — recommended default
// - 'sh-wsh-sortedmulti' : Nested SegWit (P2SH-P2WSH)
// - 'sh-sortedmulti'     : Legacy (P2SH)
// - 'tr-sortedmulti_a'   : Taproot M-of-N (P2TR script-path)
// - 'tr-musig'           : Taproot MuSig2 N-of-N (P2TR key-path)
// - 'custom'             : Custom Miniscript / pre-built descriptor
const SCRIPT_TYPE: DescriptorScriptType = 'wsh-sortedmulti';
const THRESHOLD = 2;
const TOTAL_COSIGNERS = 3;

// Sample Signet/Testnet key-origin expressions (BIP-48)
const ALICE_KEY_EXPR =
  "[e9787f86/48'/1'/0'/2']tpubDF623xUaFUQiZyxPrDxKVUezkmNbm6RZBKdkHZpA1oe3ntFhDX3mdxJQnduhpeJGXpE7TFMwm3kyAx3nbjbb1myQTbtc6TnMKZYNwgDycRy";
const BOB_KEY_EXPR =
  "[2cb5e3b5/48'/1'/0'/2']tpubDDxUpyvdCNDA2kzQGDu11QDBtNpwvFv79Mb82n8MfkJkS8iwT7hRDtQfK2877x2ZHLwDpcM2yAC3VSybRXLHrdaLFsNj4pCgaxJcCeYpMCM";
const CHARLIE_KEY_EXPR =
  "[8077c37f/48'/1'/0'/2']tpubDFgs6oRUXg6GACmxxKsNni9DY8oYysAuHWkzaRsJzXEcMnA8mbnkd6dLWmRXycYQLEMejya8xDZaNTbfeVrWMK2Hid37TwyJQY7fsJhrocV";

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
  printHeader('Signing Room SDK - Descriptor Room (2-of-3 Native SegWit) Demo');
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
    'Treasury 2-of-3 SegWit Wallet Setup',
    undefined,
    { scriptType: SCRIPT_TYPE, threshold: THRESHOLD, totalCosigners: TOTAL_COSIGNERS },
  );

  console.log('Room ID:              ', roomInfo.roomId);
  console.log('Room Type:            ', coordinatorClient.getRoomState()?.roomType);
  console.log('Encryption Key:       ', roomInfo.encryptionKey);

  await coordinatorClient.setDisplayName('Coordinator (Ops)');
  await sleep(1200);

  const signerRole = await coordinatorClient.generateAndRegisterRole({
    canContribute: true,
    canExportPayload: true,
    canExportAudit: false,
    canViewDetails: true,
    canViewSigners: true,
    canShareSession: false,
  });

  const observerRole = await coordinatorClient.generateAndRegisterRole({
    canContribute: false,
    canExportPayload: false,
    canExportAudit: true,
    canViewDetails: true,
    canViewSigners: true,
    canShareSession: false,
  });

  console.log(
    `\nWatch Link: ${coordinatorClient.getRoomLink(UI_APP_URL, true, roomInfo.defaultRoleToken)}`,
  );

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
      `   [Event] Key origin received from FP ${e.payload.fingerprint} (${e.payload.keyOriginsCount}/${TOTAL_COSIGNERS})`,
    );
  });

  const aliceRecord = aliceClient.parseKeyOrigin(ALICE_KEY_EXPR)!;
  const bobRecord = bobClient.parseKeyOrigin(BOB_KEY_EXPR)!;
  const charlieRecord = charlieClient.parseKeyOrigin(CHARLIE_KEY_EXPR)!;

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
  // PHASE 4: Build & Publish Canonical Descriptor
  // ==========================================
  await wait('4. Build, Verify & Publish 2-of-3 Native SegWit Descriptor');
  printHeader('Phase 4: Canonical Descriptor Generation');

  const built = coordinatorClient.buildCanonicalDescriptor();
  const checksumValid = coordinatorClient.verifyDescriptorChecksum(built.canonicalDescriptor);

  console.log(`Script Type: ${SCRIPT_TYPE}`);
  console.log(`Checksum:    #${built.checksum} (Valid: ${checksumValid})`);
  console.log(`Descriptor:  ${built.canonicalDescriptor}`);

  console.log('\n-> Coordinator publishing canonical descriptor to room...');
  await coordinatorClient.publishDescriptor(built.descriptor, built.canonicalDescriptor);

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
    const isPresent = s.client.verifyKeyInDescriptor(s.record);
    if (!isPresent) {
      throw new Error(`${s.name} failed local descriptor verification!`);
    }
    console.log(`-> ${s.name} verified own key [${s.record.fingerprint}] in canonical descriptor.`);
    await s.client.attestDescriptor(s.record.fingerprint, undefined, `Verified by ${s.name}`);
  }

  console.log('\nFirst Receive Address (/0/0):', coordinatorClient.getFirstReceiveAddress());
  console.log('\nBSMS 1.0 Backup:\n' + coordinatorClient.getBsmsExport());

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
