import { test, expect } from '@playwright/test';
import { RoomPage } from '../support/room.po';
import { DescriptorRoomPage } from '../support/descriptor-room.po';
import { getFixtureContent, joinRoomFromLink } from '../support/room-helper';

/**
 * Suite: Descriptor Room Edge Cases, Validation & RBAC
 * Covers Custom descriptor import/attestation, network mismatch and duplicate key guards,
 * granular RBAC restrictions, and Air-Gapped Descriptor QR export options.
 */
test.describe('Descriptor Room Edge Cases & Validation', () => {
  async function createSignetDescriptorRoom(
    page: any,
    options?: { customDescriptor?: string },
  ) {
    await page.goto('/create', { timeout: 35000 });
    await page.getByRole('button', { name: /Descriptor Room/i }).click();
    await page.getByRole('button', { name: /^Signet$/i }).click();

    if (options?.customDescriptor) {
      await page.getByRole('button', { name: /Custom/i }).click();
      await page.locator('textarea').first().fill(options.customDescriptor);
    }

    await expect(page.locator('#btn-launch-descriptor-room')).toBeEnabled({ timeout: 10000 });
    await page.locator('#btn-launch-descriptor-room').click();

    const roomPage = new RoomPage(page);
    const descPage = new DescriptorRoomPage(page);

    await expect(roomPage.activeIndicator).toBeVisible({ timeout: 30000 });
    await expect(roomPage.connectionLostBanner).toBeHidden();

    await roomPage.headerHiddenBadge.click();
    await roomPage.privacyModalRevealAll.click();
    await expect(roomPage.headerHiddenBadge).toBeHidden({ timeout: 10000 });

    return { roomPage, descPage };
  }

  test('Should launch Custom Descriptor room and complete attestation via key-origin uploads', async ({
    page,
  }) => {
    const customDesc = getFixtureContent('descriptors/custom_signet_2of2.txt').trim();
    const { descPage } = await createSignetDescriptorRoom(page, {
      customDescriptor: customDesc,
    });

    await expect(page.getByText('Custom Policy')).toBeVisible();
    await expect(page.locator('#card-descriptor-details')).toContainText('e9787f86');
    await expect(page.locator('#card-descriptor-details')).toContainText('2cb5e3b5');

    // In Custom Mode, uploading a matching key origin verifies & attests that cosigner
    await descPage.uploadKeyOrigin('descriptors/signet_key_alice.txt');
    await descPage.expectCosignerStatus('e9787f86', 'Attested');

    await descPage.uploadKeyOrigin('descriptors/signet_key_bob.txt');
    await descPage.expectCosignerStatus('2cb5e3b5', 'Attested');

    await expect(page.getByText('Descriptor Verified')).toBeVisible({ timeout: 10000 });
  });

  test('Should reject mainnet key in Signet room and block duplicate fingerprints', async ({
    page,
  }) => {
    const { roomPage, descPage } = await createSignetDescriptorRoom(page);

    // Mainnet xpub in a Signet room -> Network Mismatch alert
    await descPage.uploadKeyOrigin('descriptors/mainnet_key_wrong_net.txt');
    const alertModal = page.locator('#modal-confirm-action');
    await expect(alertModal).toBeVisible({ timeout: 5000 });
    await expect(alertModal).toContainText(/Network Mismatch|Mainnet/i);
    await roomPage.okButton.click();
    await expect(alertModal).toBeHidden();

    // Upload Alice once, then attempt duplicate upload -> Duplicate alert
    await descPage.uploadKeyOrigin('descriptors/signet_key_alice.txt');
    await expect(page.locator('#card-descriptor-details')).toContainText('e9787f86');

    await descPage.uploadKeyOrigin('descriptors/signet_key_alice.txt');
    await expect(alertModal).toBeVisible({ timeout: 5000 });
    await expect(alertModal).toContainText(/Duplicate|already/i);
    await roomPage.okButton.click();
    await expect(alertModal).toBeHidden();
  });

  test('Should enforce RBAC restrictions for a read-only descriptor guest', async ({ browser }) => {
    const coordinatorContext = await browser.newContext();
    const guestContext = await browser.newContext();
    const coordinatorPage = await coordinatorContext.newPage();
    const guestPage = await guestContext.newPage();

    const customDesc = getFixtureContent('descriptors/custom_signet_2of2.txt').trim();
    const { roomPage: coordinatorRoom } = await createSignetDescriptorRoom(coordinatorPage, {
      customDescriptor: customDesc,
    });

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

    // Generate a restricted guest link (no upload, no export, no details)
    await coordinatorRoom.generateRoleLink('full', {
      upload: false,
      exportPsbt: false,
      viewDetails: false,
      viewSigners: true,
    });
    await expect(coordinatorPage.getByText('Share Room Securely')).toBeHidden();

    const sharedLink = await coordinatorPage.evaluate(() => (window as any).__capturedClipboard);
    await joinRoomFromLink(guestPage, sharedLink);

    // Verify restricted controls are disabled/locked for the guest
    await expect(guestPage.locator('#btn-export-descriptor-qr')).toBeDisabled();
    await expect(guestPage.locator('#btn-download-descriptor')).toBeDisabled();
    await expect(guestPage.locator('#btn-import-key-scan-qr')).toBeDisabled();
    await expect(
      guestPage.locator('app-descriptor-room-view input[type="file"]').first(),
    ).toBeDisabled();
    await expect(guestPage.locator('#card-descriptor-details')).toContainText('Restricted by Role');
    await expect(guestPage.locator('#btn-download-bsms')).toBeHidden();
    await expect(guestPage.locator('#card-descriptor-details')).not.toContainText(/tb1[qp]/);

    await Promise.all([guestContext.close(), coordinatorContext.close()]);
  });

  test('Should support Air-Gapped Descriptor QR modal with BBQr, External Path, Multipath, and UR toggles', async ({
    page,
  }) => {
    const customDesc = getFixtureContent('descriptors/custom_signet_2of2.txt').trim();
    await createSignetDescriptorRoom(page, { customDescriptor: customDesc });

    await page.locator('#btn-export-descriptor-qr').click();

    const modal = page.locator('#modal-export-fountain');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('Air-Gapped Export Descriptor');

    // Defaults to External Path (0/*) with BIP-380 checksum note
    await expect(modal).toContainText('Checksum Note:');

    // Switch to Multipath (<0;1>/*) -> checksum note hides
    await modal.getByRole('button', { name: /Multipath/i }).click();
    await expect(modal).not.toContainText('Checksum Note:');

    // Switch export protocol to UR
    await modal.locator('#btn-format-ur').click();
    await expect(modal).toContainText('UR Protocol');

    await modal.locator('#btn-modal-close').click();
    await expect(modal).toBeHidden();
  });
});