import { expect, test } from "@playwright/test";

const SCREENSHOT_DIR = (
  globalThis as { process?: { env?: Record<string, string | undefined> } }
).process?.env?.SCREENSHOT_DIR;

function parseLockMinutes(text: string): number | null {
  const match = text.match(/~(\d+)m/);
  if (!match || !match[1]) {
    return null;
  }
  return Number(match[1]);
}

test.describe("ReferGo Control Plane sandbox smoke", () => {
  test("bootstraps isolated workspace and exercises CUJs 1-3 cleanly", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.goto("/");

    // 1. Zero-login sandbox bootstrap & persistent banner (Spanish default)
    const banner = page.getByTestId("sandbox-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/Modo Demo — Sesión Aislada/i);
    await expect(banner).toContainText(/Expira en \d+m/i);
    await expect(banner).toContainText("DATOS SINTÉTICOS DE PRUEBA — SIN PII REAL");

    // Ensure KPIs loaded from real API + Postgres
    await expect(page.getByTestId("kpi-orders-count")).toBeVisible();
    const initialOpenEscalations = Number(
      await page.getByTestId("kpi-open-escalations").innerText(),
    );
    expect(initialOpenEscalations).toBeGreaterThanOrEqual(1);

    // Ensure no horizontal overflow on viewport (critical on 390x844 mobile)
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);

    // Optional clean screenshot capture for Swarm UI Overview
    if (SCREENSHOT_DIR) {
      const filename =
        testInfo.project.name === "mobile" ? "mobile-390x844.png" : "desktop-1280x800.png";
      await page.screenshot({
        path: `${SCREENSHOT_DIR.replace(/\/+$/, "")}/${filename}`,
        fullPage: false,
      });
    }

    // 2. EN/ES toggle + Peru domain tooltips
    for (const term of ["Yape", "Plin", "Shalom", "Olva", "DNI"]) {
      const trigger = page.locator(`[data-tooltip-term="${term}"]`).first();
      await expect(trigger).toBeVisible();
      await trigger.focus();
      await expect(page.getByRole("tooltip")).toBeVisible();
    }

    await page.getByTestId("lang-en").click();
    await expect(banner).toContainText(/Demo Mode — Isolated Session/i);
    await expect(banner).toContainText(/Expires in \d+m/i);
    await page.getByTestId("lang-es").click();
    await expect(banner).toContainText(/Modo Demo — Sesión Aislada/i);

    // 3. Escalation triage: OPEN -> HANDLED
    const firstEscalation = page.locator('[data-escalation-status="OPEN"]').first();
    await expect(firstEscalation).toBeVisible();
    const escalationTestId = await firstEscalation.getAttribute("data-testid");
    expect(escalationTestId).toBeTruthy();

    await firstEscalation.locator("input[type='text']").fill("Handled during Playwright smoke");
    await firstEscalation.getByTestId("mark-handled-btn").click();
    await expect(page.getByTestId(escalationTestId as string)).toHaveAttribute(
      "data-escalation-status",
      "HANDLED",
    );

    // 4. 45m-locked session GREATEST() preservation + RELEASE masking + re-extend
    const lockedSessionCard = page
      .locator('[data-phone-masked="+51 9** *** 001"]')
      .first();
    await expect(lockedSessionCard).toBeVisible();

    const beforeLockText = await lockedSessionCard.getByTestId("session-lock-status").innerText();
    const beforeMinutes = parseLockMinutes(beforeLockText);
    expect(beforeMinutes).not.toBeNull();
    // Baseline lock is seeded +45m; remain resilient if a local DB was seeded >15m ago.
    expect(beforeMinutes as number).toBeGreaterThanOrEqual(20);

    // Extend +30m should NEVER shorten an existing lock via GREATEST()
    const [extendRes] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/takeover") && res.request().method() === "POST",
      ),
      lockedSessionCard.getByTestId("extend-takeover-btn").click(),
    ]);
    expect(extendRes.status()).toBe(200);
    await expect(lockedSessionCard).toContainText("Capa EXTEND");
    const afterExtendText = await lockedSessionCard.getByTestId("session-lock-status").innerText();
    const afterExtendMinutes = parseLockMinutes(afterExtendText);
    expect(afterExtendMinutes).not.toBeNull();
    expect(afterExtendMinutes as number).toBeGreaterThanOrEqual((beforeMinutes as number) - 1);
    expect(afterExtendMinutes as number).toBeGreaterThanOrEqual(28);

    // Release should mask baseline 45m lock
    await lockedSessionCard.getByTestId("release-takeover-btn").click();
    await expect(lockedSessionCard).toContainText("Capa RELEASE");
    await expect(lockedSessionCard.getByTestId("session-lock-status")).toContainText(
      /Bot activo \(sin pausa\)/i,
    );

    // Re-extending after RELEASE should yield ~30m (NOT resurrect baseline longer lock)
    await lockedSessionCard.getByTestId("extend-takeover-btn").click();
    await expect(lockedSessionCard).toContainText("Capa EXTEND");
    const afterReExtendText = await lockedSessionCard.getByTestId("session-lock-status").innerText();
    const afterReExtendMinutes = parseLockMinutes(afterReExtendText);
    expect(afterReExtendMinutes).not.toBeNull();
    expect(afterReExtendMinutes as number).toBeGreaterThanOrEqual(26);
    expect(afterReExtendMinutes as number).toBeLessThanOrEqual(32);
    if ((beforeMinutes as number) >= 34) {
      expect(afterReExtendMinutes as number).toBeLessThan(beforeMinutes as number);
    }

    // 5. Failed delivery resolution
    await page.getByTestId("tab-deliveries").click();
    const unresolvedDelivery = page.locator('[data-resolved="false"]').first();
    await expect(unresolvedDelivery).toBeVisible();
    const deliveryTestId = await unresolvedDelivery.getAttribute("data-testid");
    await unresolvedDelivery.getByTestId("resolve-delivery-btn").click();
    await expect(page.getByTestId(deliveryTestId as string)).toHaveAttribute(
      "data-resolved",
      "true",
    );

    // 6. Orders panel synthetic fixture check (no PII outside allowlist)
    await page.getByTestId("tab-orders").click();
    const ordersPanel = page.getByTestId("orders-panel");
    await expect(ordersPanel).toBeVisible();
    await expect(ordersPanel).toContainText("12345678");

    // 7. Agencies accent-insensitive search, missingCoords, Haversine, and sync runs
    await page.getByTestId("tab-agencies").click();
    await expect(page.getByTestId("agencies-explorer")).toBeVisible();
    await page.getByTestId("agency-search-input").fill("tupac");
    await expect(page.getByTestId("agency-card-OL-TRU-TUPAC")).toBeVisible();
    await expect(page.getByTestId("agencies-total-count")).toContainText("1");

    await page.getByTestId("agency-search-input").fill("");
    await page.getByTestId("agency-needs-review-toggle").check();
    await page.getByTestId("agency-missing-coords-toggle").check();
    await expect(page.getByTestId("agency-card-SH-SYNTH-NULL-01")).toBeVisible();
    await expect(page.getByTestId("agency-card-OL-SYNTH-REVIEW-02")).toBeVisible();

    await page.getByTestId("agency-needs-review-toggle").uncheck();
    await page.getByTestId("agency-missing-coords-toggle").uncheck();
    await page.getByTestId("preset-lima-btn").click();
    await expect(page.getByTestId("agency-card-SH-LIM-MIRAFLORES")).toContainText("km");

    await expect(page.getByTestId("agency-sync-runs-panel")).toContainText(
      "aborted_circuit_breaker",
    );

    // 8. Audit log drawer lists session mutations
    await page.getByTestId("open-audit-drawer").click();
    const drawer = page.getByTestId("audit-log-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("ESCALATION_TRIAGED");
    await expect(drawer).toContainText("TAKEOVER_RELEASED");
    await expect(drawer).toContainText("DELIVERY_RESOLVED");
    await page.getByTestId("close-audit-drawer").click();

    // 9. PII scan over rendered body text (allowlist: synthetic DNI 12345678 / 00000000)
    const bodyText = await page.locator("body").innerText();
    const unmaskedPhoneRegex = /\+?51\s?9\d{2}\s?\d{3}\s?\d{3}/g;
    expect(bodyText.match(unmaskedPhoneRegex)).toBeNull();
    const dniMatches = bodyText.match(/\b\d{8}\b/g) ?? [];
    for (const candidate of dniMatches) {
      expect(["12345678", "00000000"]).toContain(candidate);
    }

    // 10. Reset Workspace clears overrides back to baseline
    await page.getByTestId("reset-workspace-btn").click();
    await expect(page.getByTestId("status-toast")).toContainText(/restablecidos al estado base/i);
    await page.getByTestId("tab-overview").click();
    await expect(page.getByTestId("kpi-open-escalations")).toHaveText(
      String(initialOpenEscalations),
    );

    // 11. Zero console / page errors
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
