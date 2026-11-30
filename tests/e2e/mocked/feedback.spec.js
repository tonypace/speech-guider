const { test, expect } = require('@playwright/test');
const { openHome } = require('../helpers/app');

test('report groups persist, restore speakers, and advance after saving without technical controls', async ({ page }) => {
    let preferences = {
        selections: { speaker_id: 'spk_010', grade: 'G7', level: 'B', chatty: false,
            speaker: { gender: 'male', l1: 'mandarin', mask: false, shy: false, distant: false },
            judgment: '', atonal: false, metronome: false, finals: [], sounds: [], fluency: [],
            mic: 'wireless_nr', missed_contacts: [], spurious_contacts: [], lat_flutter: false,
            animation_other: false, animation_note: '', not_for_training: true },
        speakers: { spk_009: { gender: 'female', l1: 'other', mask: true, shy: true, distant: false } },
        next_speaker_number: 10,
    };
    await page.route('**/api/feedback-preferences', async route => {
        if (route.request().method() === 'PUT') preferences.selections = route.request().postDataJSON();
        await route.fulfill({ json: preferences });
    });
    await page.route('**/api/export-feedback', async route => {
        const body = route.request().postDataBuffer().toString('utf8');
        expect(body).toContain('name="payload_file"');
        expect(body).toContain('name="parity_streams_file"');
        const labels = JSON.parse(body.match(/name="report_json"\r\n\r\n([^\r]+)/)[1]);
        preferences.speakers[labels.speaker_id] = labels.speaker;
        preferences.next_speaker_number++;
        preferences.selections = { ...labels, speaker_id: 'spk_011' };
        await route.fulfill({ json: { success: true, preferences } });
    });
    await openHome(page);
    await page.locator('[data-dev-export-tab="analysis"]').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('select')).toHaveCount(1);
    await expect(dialog).not.toContainText(/R5|R6|parity|intake/i);
    await expect(dialog.locator('[name="speaker_id"]')).toHaveValue('spk_010');
    await dialog.locator('[name="grade"][value="G8"]').check();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Save report', exact: true })).toBeFocused();
    await dialog.locator('[name="grade"][value="G7"]').check();
    await dialog.locator('[name="judgment"][value="weak"]').check();
    await expect(dialog.locator('[name="fluency"][value="hesitation"]')).toBeChecked();
    await dialog.locator('[name="judgment"][value="strong"]').check();
    await expect(dialog.locator('[name="fluency"][value="hesitation"]')).not.toBeChecked();
    await dialog.locator('[name="fluency"][value="repeat"]').check();
    await dialog.locator('[name="animation"][value="animation_other"]').check();
    await dialog.locator('[name="animation_note"]').fill('Brief contact was missed.');
    await dialog.locator('[name="speaker_id"]').selectOption('spk_009');
    await expect(dialog.locator('[name="gender"][value="female"]')).toBeChecked();
    await expect(dialog.locator('[name="l1"][value="other"]')).toBeChecked();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.reload();
    await page.locator('[data-dev-export-tab="analysis"]').click();
    await expect(dialog.locator('[name="speaker_id"]')).toHaveValue('spk_009');
    await expect(dialog.locator('[name="fluency"][value="repeat"]')).toBeChecked();
    await expect(dialog.locator('[name="animation_note"]')).toHaveValue('Brief contact was missed.');
    await expect(dialog.locator('[name="not_for_training"]')).toBeChecked();
    await page.setViewportSize({ width: 1366, height: 1000 });
    await page.screenshot({ path: 'test-results/classroom-report.png', fullPage: true });
    for (const width of [768, 390]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
        const save = page.getByRole('button', { name: 'Save report', exact: true });
        await save.scrollIntoViewIfNeeded();
        await expect(save).toBeInViewport();
    }
    await page.getByRole('button', { name: 'Save report', exact: true }).click();
    await expect(dialog.locator('[name="speaker_id"]')).toHaveValue('spk_011');
    await expect(dialog).toBeHidden();
});
