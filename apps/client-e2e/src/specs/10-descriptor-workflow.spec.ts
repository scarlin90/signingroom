import { test, expect } from '@playwright/test';
import { RoomPage } from '../support/room.po';
import { DescriptorRoomPage } from '../support/descriptor-room.po';
import { joinRoomFromLink } from '../support/room-helper';

/**
 * Suite: Multi-User Descriptor Room Workflow
 * Verifies the end-to-end 2-of-3 Signet multisig wallet setup lifecycle across
 * Coordinator and Guest contexts: creation, RBAC link sharing, real-time key origin
 * collection (.txt + .json), canonical descriptor publication, multi-user attestation,
 * and forensic export (CSV / PDF).
 */
test.describe('Multi-User Descriptor Room Workflow', () => {
  test('Coordinator and Guest should complete a 2-of-3 SegWit descriptor ceremony in real-time', async ({
    browser,
  }) => {
    const coordinatorContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const coordinatorPage = await coordinatorContext.newPage();
    const guestPage = await guestContext.newPage();

    // --- Coordinator creates a 2-of-3 Signet SegWit Descriptor Room ---
    await coordinatorPage.goto('/create', { timeout: 35000 });
    await coordinatorPage.getByRole('button', { name: /Descriptor Room/i }).click();
    await coordinatorPage.getByRole('button', { name: /^Signet$/i }).click();

    // SegWit (wsh-sortedmulti) with default 2-of-3 quorum
    await coordinatorPage.locator('#btn-launch-descriptor-room').click();

    const coordinatorRoom = new RoomPage(coordinatorPage);
    const coordinatorDesc = new DescriptorRoomPage(coordinatorPage);

    await expect(coordinatorRoom.activeIndicator).toBeVisible({ timeout: 30000 });
    await expect(coordinatorRoom.connectionLostBanner).toBeHidden();

    // Reveal all privacy blurs for Coordinator
    await coordinatorRoom.headerHiddenBadge.click();
    await coordinatorRoom.privacyModalRevealAll.click();
    await expect(coordinatorRoom.headerHiddenBadge).toBeHidden({ timeout: 10000 });

    await expect(coordinatorPage.getByText('Descriptor Proposal')).toBeVisible();
    await expect(coordinatorPage.getByText('2-of-3')).toBeVisible();
    await expect(coordinatorPage.getByText(/Step 1 of 2 · Collect Key Origins/i)).toBeVisible();

    // --- Coordinator generates RBAC guest link and shares with Guest ---
    await coordinatorPage.evaluate(() => {
      (window as any).__capturedClipboard = '';
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (text: string) => {
            (window as any).__capturedClipboard = text;
            return Promise.resolve();
          },
          readText: () => Promise.resolve((window as any).__capturedClipboard),
        },
        configurable: true,
        writable: true,
      });
    });

    await coordinatorRoom.generateRoleLink('full', {
      upload: true,
      exportPsbt: true,
      viewDetails: true,
      viewSigners: true,
    });
    await expect(coordinatorPage.getByText('Share Room Securely')).toBeHidden();

    const sharedLink = await coordinatorPage.evaluate(() => (window as any).__capturedClipboard);
    expect(sharedLink).toContain('http');

    // --- Guest joins and verifies real-time session sync ---
    const guestRoom = await joinRoomFromLink(guestPage, sharedLink);
    const guestDesc = new DescriptorRoomPage(guestPage);

    await expect(coordinatorRoom.sessionIdButton).toContainText('2');
    await expect(guestRoom.sessionIdButton).toContainText('2');

    // --- Multi-user key origin collection (.txt and Coldcard .json) ---
    // Coordinator uploads Alice (e9787f86)
    await coordinatorDesc.uploadKeyOrigin('descriptors/signet_key_alice.txt');
    await expect(coordinatorPage.locator('#card-descriptor-details')).toContainText('e9787f86');
    await expect(guestPage.locator('#card-descriptor-details')).toContainText('e9787f86');

    // Guest uploads Bob (2cb5e3b5) via BIP-380 text and Charlie (8077c37f) via JSON keystore
    await guestDesc.uploadKeyOrigin('descriptors/signet_key_bob.txt');
    await expect(guestPage.locator('#card-descriptor-details')).toContainText('2cb5e3b5');

    await guestDesc.uploadKeyOrigin('descriptors/signet_key_charlie.json');
    await expect(guestPage.locator('#card-descriptor-details')).toContainText('8077c37f');

    // --- Coordinator publishes canonical descriptor ---
    await expect(coordinatorDesc.publishButton).toBeVisible({ timeout: 10000 });
    await coordinatorDesc.publishButton.click();

    await expect(coordinatorDesc.firstReceiveAddressBox).toBeVisible({ timeout: 10000 });
    await expect(coordinatorDesc.firstReceiveAddressBox).toContainText(/tb1q[0-9a-z]{38,58}/);

    const [bsmsDownload] = await Promise.all([
      coordinatorPage.waitForEvent('download'),
      coordinatorDesc.downloadBsmsButton.click(),
    ]);
    expect(bsmsDownload.suggestedFilename()).toMatch(/^wallet_descriptor_[a-z0-9]{8}\.bsms$/i);

    // Both participants transition to Step 2 and see the 8-char BIP-380 checksum
    await expect(coordinatorPage.getByText(/Step 2 of 2 · Verify & Attest/i)).toBeVisible({
      timeout: 10000,
    });
    await expect(guestPage.getByText(/Step 2 of 2 · Verify & Attest/i)).toBeVisible({
      timeout: 10000,
    });

    // Switch to Policy & Checksum tab and verify details render
    await coordinatorDesc.rawTabButton.click();
    await expect(coordinatorPage.getByText(/2 of 3 Required/i)).toBeVisible();
    await coordinatorDesc.keysTabButton.click();

    // --- Multi-user attestation ---
    // Coordinator attests Alice's key (uploaded from Coordinator's session)
    await coordinatorDesc.getAttestButton('e9787f86').click();
    await coordinatorDesc.expectCosignerStatus('e9787f86', 'Attested');
    await guestDesc.expectCosignerStatus('e9787f86', 'Attested');

    // Guest attests Bob's and Charlie's keys (uploaded from Guest's session)
    await guestDesc.getAttestButton('2cb5e3b5').click();
    await guestDesc.getAttestButton('8077c37f').click();

    // --- Verify completion state & descriptor CSV export ---
    await expect(coordinatorPage.getByText('Descriptor Verified')).toBeVisible({ timeout: 10000 });
    await expect(guestPage.getByText('Descriptor Verified')).toBeVisible({ timeout: 10000 });
    await expect(coordinatorPage).toHaveTitle(/Descriptor Verified/i);

    // Verify CSV download uses the descriptor_ filename prefix
    await coordinatorRoom.csvActionButton.click();
    const csvDownloadPromise = coordinatorPage.waitForEvent('download');
    await coordinatorRoom.csvDownloadButton.click();
    const csvDownload = await csvDownloadPromise;
    expect(csvDownload.suggestedFilename()).toMatch(/^descriptor_.*\.csv$/);

    await Promise.all([guestContext.close(), coordinatorContext.close()]);
  });
});

test.describe('Descriptor Script Types & Quorum Matrix', () => {
  const scriptScenarios = [
    {
      name: 'Legacy (2-of-2)',
      buttonSelector: '#select-script-sh-sortedmulti',
      totalCosigners: 2,
      threshold: 2,
      expectedQuorumText: '2-of-2',
      expectedDescriptorPrefix: 'sh(sortedmulti(2,',
      expectedAddressPattern: /2[1-9A-HJ-NP-Za-km-z]{33,34}/,
      fixtures: ['descriptors/signet_key_alice.txt', 'descriptors/signet_key_bob.txt'],
      fingerprints: ['e9787f86', '2cb5e3b5'],
    },
    {
      name: 'Nested SegWit (2-of-3)',
      buttonSelector: '#select-script-sh-wsh-sortedmulti',
      totalCosigners: 3,
      threshold: 2,
      expectedQuorumText: '2-of-3',
      expectedDescriptorPrefix: 'sh(wsh(sortedmulti(2,',
      expectedAddressPattern: /2[1-9A-HJ-NP-Za-km-z]{33,34}/,
      fixtures: [
        'descriptors/signet_key_alice.txt',
        'descriptors/signet_key_bob.txt',
        'descriptors/signet_key_charlie.txt',
      ],
      fingerprints: ['e9787f86', '2cb5e3b5', '8077c37f'],
    },
    {
      name: 'Taproot (2-of-3)',
      buttonSelector: '#select-script-tr-sortedmulti_a',
      totalCosigners: 3,
      threshold: 2,
      expectedQuorumText: '2-of-3',
      expectedDescriptorPrefix: 'tr(',
      expectedAddressPattern: /tb1p[0-9a-z]{58}/,
      fixtures: [
        'descriptors/signet_key_alice.txt',
        'descriptors/signet_key_bob.txt',
        'descriptors/signet_key_charlie.txt',
      ],
      fingerprints: ['e9787f86', '2cb5e3b5', '8077c37f'],
    },
    {
      name: 'Taproot MuSig2 (2-of-2 N-of-N)',
      buttonSelector: '#select-script-tr-musig',
      totalCosigners: 2,
      threshold: 2,
      expectedQuorumText: '2-of-2',
      expectedDescriptorPrefix: 'tr(musig(',
      expectedAddressPattern: /tb1p[0-9a-z]{58}/,
      fixtures: ['descriptors/signet_key_alice.txt', 'descriptors/signet_key_bob.txt'],
      fingerprints: ['e9787f86', '2cb5e3b5'],
    },
  ];

  for (const scenario of scriptScenarios) {
    test(`Should create, publish, and verify ${scenario.name} descriptor`, async ({ page }) => {
      await page.goto('/create', { timeout: 35000 });
      await page.getByRole('button', { name: /Descriptor Room/i }).click();
      await page.getByRole('button', { name: /^Signet$/i }).click();
      await page.locator(scenario.buttonSelector).click();

      // Set Total Cosigners (N) and, if present, Required Signers (M)
      const sliders = page.locator('input[type="range"]');
      await sliders.nth(0).fill(String(scenario.totalCosigners));
      if ((await sliders.count()) > 1) {
        await sliders.nth(1).fill(String(scenario.threshold));
      }

      await page.locator('#btn-launch-descriptor-room').click();

      const roomPage = new RoomPage(page);
      const descPage = new DescriptorRoomPage(page);

      await expect(roomPage.activeIndicator).toBeVisible({ timeout: 30000 });
      await roomPage.headerHiddenBadge.click();
      await roomPage.privacyModalRevealAll.click();
      await expect(roomPage.headerHiddenBadge).toBeHidden({ timeout: 10000 });

      await expect(page.getByText(scenario.expectedQuorumText)).toBeVisible();

      for (let i = 0; i < scenario.fixtures.length; i++) {
        await descPage.uploadKeyOrigin(scenario.fixtures[i]);
        await expect(page.locator('#card-descriptor-details')).toContainText(
          scenario.fingerprints[i],
        );
      }

      await expect(descPage.publishButton).toBeVisible({ timeout: 10000 });
      await descPage.publishButton.click();

      // Verify /0/0 first receive address renders with the expected script prefix
      await expect(descPage.firstReceiveAddressBox).toBeVisible({ timeout: 10000 });
      await expect(descPage.firstReceiveAddressBox).toContainText(
        scenario.expectedAddressPattern,
      );
      await expect(descPage.downloadBsmsButton).toBeEnabled();

      await expect(page.locator('#card-descriptor-details')).toContainText(
        scenario.expectedDescriptorPrefix,
        { timeout: 10000 },
      );

      await page.waitForTimeout(1100);

      for (const fp of scenario.fingerprints) {
        const attestBtn = descPage.getAttestButton(fp);
        await expect(attestBtn).toBeEnabled({ timeout: 10000 });
        await attestBtn.click();
        await descPage.expectCosignerStatus(fp, 'Attested');
      }

      await expect(page.getByText('Descriptor Verified')).toBeVisible({ timeout: 10000 });
    });
  }
});