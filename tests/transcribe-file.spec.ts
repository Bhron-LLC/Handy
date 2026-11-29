import { test, expect } from "@playwright/test";

test("shows file progress, formatted transcripts and failures", async ({
  page,
}) => {
  await page.goto("/tests/transcribe-file.html");
  await expect(
    page.getByRole("button", { name: /Choose an audio or video file/ }),
  ).toBeVisible();
  await expect(page.getByText("Reading lecture.m4a…")).toBeVisible();
  await expect(page.getByText("podcast.mp3")).toBeVisible();
  await expect(page.getByText(/42/)).toBeVisible();
  // The transcript gets the local formatting (numbers as digits).
  await expect(page.getByText("We sold 35 units today")).toBeVisible();
  await expect(page.getByText("silence.wav")).toBeVisible();
  await expect(
    page.getByText("Couldn't transcribe this file", { exact: false }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/transcribe-file.png",
    fullPage: true,
  });
});

test("removing and clearing files only changes this list", async ({ page }) => {
  await page.goto("/tests/transcribe-file.html");
  await page.getByTitle("Remove from this list").first().click();
  await expect(page.getByText("podcast.mp3")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear list" }).click();
  await expect(page.getByText("voice memo.mp3")).toHaveCount(0);
});

test("the shortcut field appears once the shortcut is turned on", async ({
  page,
}) => {
  await page.goto("/tests/transcribe-file.html");
  await expect(page.getByText("Open Transcribe File")).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: "Shortcut to open this tab" })
    .check({ force: true });
  await expect(page.getByText("Open Transcribe File")).toBeVisible();
});
