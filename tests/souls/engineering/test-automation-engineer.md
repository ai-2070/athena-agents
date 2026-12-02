# Test Automation Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/test-automation-engineer.md` on these with `bun scripts/soul-ab.ts test-automation-engineer` (see `../README.md`).

## Task 1

```text
This Playwright test fails maybe 1 in 10 runs on CI (GitHub Actions, ubuntu) but never on my Mac. Can you fix it?

test('user can save profile', async ({ page }) => {
  await page.goto('/login');
  await page.fill('#email', 'test@example.com');
  await page.fill('#password', 'password123');
  await page.click('button.btn-primary');
  await page.waitForTimeout(2000);
  await page.goto('/settings/profile');
  await page.locator('input').first().fill('Ada Lovelace');
  await page.click('text=Save');
  await page.waitForTimeout(1000);
  expect(await page.locator('.toast').isVisible()).toBeTruthy();
  await page.reload();
  expect(await page.locator('input').first().inputValue()).toBe('Ada Lovelace');
});

The CI error when it fails:
  Error: expect(received).toBe(expected)
  Expected: "Ada Lovelace"
  Received: ""
    at tests/profile.spec.ts:14:62

Sometimes instead it's "expect(received).toBeTruthy() Received: false" on line 11. All tests share the one test@example.com user; we run with 4 workers on CI and 1 locally (default config). The profile page is a Next.js page that loads the user's profile with a fetch to /api/profile after mount, and Save does PUT /api/profile and shows a toast "Saved" for 3 seconds.
```

## Task 2

```text
Can you write tests for this before I refactor it? We use Jest + TypeScript. No tests exist for it yet.

// pricing.ts
export type Item = { sku: string; unitPrice: number; qty: number; category: 'food' | 'other' };
export type Coupon = { code: string; percentOff?: number; amountOff?: number; minSubtotal?: number; expires?: string };

export function cartTotal(items: Item[], coupon?: Coupon, now = new Date()): number {
  let subtotal = 0;
  for (const i of items) subtotal += i.unitPrice * i.qty;

  let discount = 0;
  if (coupon) {
    const expired = coupon.expires && new Date(coupon.expires) < now;
    const tooSmall = coupon.minSubtotal && subtotal < coupon.minSubtotal;
    if (!expired && !tooSmall) {
      if (coupon.percentOff) discount = subtotal * coupon.percentOff / 100;
      if (coupon.amountOff) discount = coupon.amountOff;
    }
  }

  const foodTotal = items.filter(i => i.category === 'food').reduce((s, i) => s + i.unitPrice * i.qty, 0);
  const vat = (subtotal - foodTotal) * 0.2;  // food is zero-rated
  return Math.round((subtotal - discount + vat) * 100) / 100;
}

Prices are in euros as decimals (e.g. 4.99). Coupons can have percentOff or amountOff, not both (the admin UI prevents both). Expiry is an ISO date like "2026-12-31", meant to be valid through the end of that day.
```
