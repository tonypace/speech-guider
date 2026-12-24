const { test, expect } = require('@playwright/test');

function wav(seconds) {
    const samples = seconds * 16000;
    const buffer = Buffer.alloc(44 + samples * 2);
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(buffer.length - 8, 4);
    buffer.write('WAVEfmt ', 8);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20);
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(16000, 24);
    buffer.writeUInt32LE(32000, 28);
    buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36);
    buffer.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(3200 * Math.sin(i / 13)), 44 + 2 * i);
    return buffer;
}

test.use({
    permissions: ['microphone'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

test('teacher and generated readings keep separate cue maps', async ({ page }) => {
    await page.route('**/api/speech-teacher/generate', route => route.fulfill({
        headers: { 'Content-Type': 'audio/wav', 'X-Speech-Cues': '0:24000,48000:64000' },
        body: wav(4),
    }));
    await page.goto('/');
    await page.getByRole('tab', { name: 'Speech Teacher' }).click();
    await page.getByLabel('Speech text').fill('First phrase.\nSecond phrase.');
    await page.getByRole('button', { name: 'Set phrases' }).click();
    await page.getByLabel('Import teacher recording').setInputFiles({ name: 'teacher.wav', mimeType: 'audio/wav', buffer: wav(5) });
    await expect(page.getByText('Teacher exemplar · 0:05')).toBeVisible();
    const rehearsal = page.getByRole('button', { name: 'Rehearse', exact: true });
    await expect(rehearsal).toBeDisabled();
    await page.getByLabel('Phrase 1 start', { exact: true }).fill('0');
    await page.getByLabel('Phrase 1 end', { exact: true }).fill('1');
    await page.getByLabel('Phrase 2 start', { exact: true }).fill('2');
    await page.getByLabel('Phrase 2 end', { exact: true }).fill('4');
    await page.getByRole('button', { name: 'Generate locally' }).click();
    const exemplar = page.getByRole('combobox', { name: 'Exemplar', exact: true });
    await expect(exemplar).toHaveValue('Generated');
    await expect(page.getByLabel('Phrase 2 start', { exact: true })).toHaveValue('3');
    await exemplar.selectOption('Teacher');
    await expect(page.getByLabel('Phrase 2 start', { exact: true })).toHaveValue('2');
    await expect(rehearsal).toBeEnabled();
    await page.getByRole('button', { name: 'Audition echo' }).click();
    await expect(page.getByText('Echo audition', { exact: false })).toBeVisible();
    await expect(page.getByLabel('Phrase 2 start', { exact: true })).toHaveValue('2');
    await page.getByLabel('Speech text').fill('Revised phrase.');
    await expect(rehearsal).toBeDisabled();
});

test('Speech Teacher records through Help, replays, and reopens a saved take', async ({ page }) => {
    const saved = [];
    let media = [];
    await page.route('**/api/speech-teacher/generate', route => route.fulfill({
        headers: { 'Content-Type': 'audio/wav', 'X-Speech-Cues': '0:16000,40000:56000,72000:88000' },
        body: wav(6),
    }));
    await page.route('**/api/speech-teacher/library', async route => {
        if (route.request().method() === 'GET') return route.fulfill({ json: saved });
        const body = route.request().postDataBuffer();
        const parts = body.toString('latin1').split(/\r\n--[^\r\n]+\r\n/);
        const metadata = parts.find(part => part.includes('name="metadata"')).split('\r\n\r\n')[1];
        media = parts.filter(part => part.includes('Content-Type: audio/wav')).map(part =>
            Buffer.from(part.slice(part.indexOf('RIFF')), 'latin1'));
        const record = { ...JSON.parse(metadata), id: '9d4436f5-94ab-45cf-bb9f-336fcf76712d' };
        saved.push(record);
        return route.fulfill({ status: 201, json: record });
    });
    await page.route('**/api/speech-teacher/library/*/*', route => route.fulfill({
        contentType: 'audio/wav', body: route.request().url().endsWith('/model') ? wav(6) : media[1],
    }));
    await page.goto('/');
    await page.getByRole('tab', { name: 'Speech Teacher' }).click();
    await page.getByLabel('Speech text').fill('We saved you a seat.\nAnd look over there.\nWe saved you a seat.');
    await page.getByRole('button', { name: 'Set phrases' }).click();
    await page.getByRole('button', { name: 'Generate locally' }).click();
    await expect(page.getByRole('button', { name: 'Rehearse', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Rehearse', exact: true }).click();
    const help = page.getByRole('button', { name: 'Help', exact: true });
    await expect(help).toBeEnabled({ timeout: 10000 });
    await help.click();
    await expect(page.getByText('Listening to exemplar', { exact: true })).toBeVisible();
    await expect(page.getByText('Phrase 2 of 3', { exact: true })).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Mark for review' }).click();
    await expect(page.getByText('End of guide · Finish when ready')).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page.getByText('Take ready for review.')).toBeVisible();
    await page.getByRole('button', { name: '3. We saved you a seat.' }).click();
    await page.getByRole('button', { name: 'Play me', exact: true }).click();
    const player = page.locator('[data-speech="player"]');
    await expect.poll(() => player.evaluate(audio => audio.duration)).toBeGreaterThan(0.5);
    await page.getByLabel('Saved take name').fill('Recovery run');
    await page.getByRole('button', { name: 'Save take locally' }).click();
    await expect(page.getByText('Take saved locally.')).toBeVisible();
    expect(saved[0].finish).toBe('complete');
    expect(saved[0].assisted).toHaveLength(1);
    expect(saved[0].windows[1].start).toBeGreaterThan(saved[0].assisted[0].start);
    await page.reload();
    await page.getByRole('tab', { name: 'Speech Teacher' }).click();
    await page.getByRole('button', { name: 'Saved recordings' }).click();
    await expect(page.getByText('Recovery run · Generated · Complete take')).toBeVisible();
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByRole('button', { name: '3. We saved you a seat.' })).toBeVisible();
});

test('Speech Teacher records and seeks across five minutes @long', async ({ page }) => {
    test.skip(!process.env.SPEECH_TEACHER_LONG_TEST, 'Enable the wall-clock capture test explicitly.');
    test.setTimeout(360000);
    await page.route('**/api/speech-teacher/generate', route => route.fulfill({
        headers: { 'Content-Type': 'audio/wav', 'X-Speech-Cues': '0:1600000,1600000:3200000,3200000:4800000' },
        body: wav(300),
    }));
    await page.goto('/');
    await page.getByRole('tab', { name: 'Speech Teacher' }).click();
    await page.getByLabel('Speech text').fill('First phrase.\nMiddle phrase.\nFinal phrase.');
    await page.getByRole('button', { name: 'Set phrases' }).click();
    await page.getByRole('button', { name: 'Generate locally' }).click();
    await page.getByRole('button', { name: 'Rehearse', exact: true }).click();
    await expect(page.getByText('End of guide · Finish when ready')).toBeVisible({ timeout: 330000 });
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await page.getByRole('button', { name: 'Play full take' }).click();
    const player = page.locator('[data-speech="player"]');
    await expect.poll(() => player.evaluate(audio => audio.duration)).toBeGreaterThan(300);
    for (const target of [4, 153, 301]) {
        await player.evaluate((audio, targetTime) => {
            audio.pause();
            audio.currentTime = targetTime;
        }, target);
        await expect.poll(() => player.evaluate(audio => !audio.seeking && audio.currentTime)).toBeCloseTo(target, 2);
    }
});
