import { expect, test, type Page } from '@playwright/test';

const routePaths = {
  Home: '/',
  Collection: '/collection',
  About: '/about',
  Contact: '/contact',
} as const;

type HeaderRoute = keyof typeof routePaths;

async function settleLayout(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    const finiteAnimations = (document.getAnimations?.() ?? []).filter((animation) => {
      const endTime = animation.effect?.getComputedTiming?.().endTime;
      return typeof endTime === 'number' && Number.isFinite(endTime);
    });

    await Promise.race([
      Promise.all(finiteAnimations.map((animation) => animation.finished.catch(() => {}))),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);

    const nav = document.querySelector('nav');
    if (!nav) throw new Error('Header navigation is missing');

    const getGeometry = () =>
      [nav, ...nav.querySelectorAll('a, button')].flatMap((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return [x, y, width, height].map((value) => Math.round(value * 1000) / 1000);
      });

    let previous = getGeometry();
    let stableFrames = 0;
    const deadline = performance.now() + 2000;

    while (stableFrames < 3 && performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      const current = getGeometry();
      stableFrames =
        current.length === previous.length &&
        current.every((value, index) => value === previous[index])
          ? stableFrames + 1
          : 0;
      previous = current;
    }

    if (stableFrames < 3) throw new Error('Header geometry did not settle within 2 seconds');
  });
}

async function measureHeader(page: Page) {
  const nav = page.locator('nav').first();
  const elements = {
    logo: nav.getByRole('link', { name: 'Go to homepage' }),
    home: nav.getByRole('tab', { name: 'Home', exact: true }),
    collection: nav.getByRole('tab', { name: 'Collection', exact: true }),
    about: nav.getByRole('tab', { name: 'About', exact: true }),
    contact: nav.getByRole('tab', { name: 'Contact', exact: true }),
    login: nav.getByRole('button', { name: 'Login' }),
    cart: nav.getByRole('link', { name: 'Cart' }),
  };
  const boxes: Record<string, { x: number; y: number; width: number; height: number }> = {};

  for (const [name, locator] of Object.entries(elements)) {
    const box = await locator.boundingBox();
    if (!box) throw new Error(`Header element "${name}" has no bounding box`);
    boxes[name] = {
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(box.height),
    };
  }

  return {
    boxes,
    viewportClientWidth: await page.evaluate(() => document.documentElement.clientWidth),
  };
}

const transitions: Array<[HeaderRoute, HeaderRoute]> = [
  ['Home', 'Collection'],
  ['Collection', 'Home'],
  ['Collection', 'About'],
  ['About', 'Collection'],
  ['Collection', 'Contact'],
  ['Contact', 'Collection'],
];

test('desktop header elements keep their positions across primary routes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const [from, to] of transitions) {
    await page.goto(routePaths[from], { waitUntil: 'networkidle' });
    await settleLayout(page);
    const before = await measureHeader(page);

    await page.getByRole('tab', { name: to, exact: true }).click();
    await expect(page).toHaveURL(routePaths[to]);
    await settleLayout(page);

    if (to === 'Collection') {
      await expect(page.getByRole('button', { name: 'Search' })).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: 'Search' })).toHaveCount(0);
    }

    const after = await measureHeader(page);
    expect(after.viewportClientWidth).toBe(before.viewportClientWidth);
    for (const [name, box] of Object.entries(before.boxes)) {
      for (const axis of ['x', 'y', 'width', 'height'] as const) {
        expect(
          Math.abs(after.boxes[name][axis] - box[axis]),
          `${name} ${axis} changed navigating ${from} → ${to}`
        ).toBeLessThanOrEqual(1);
      }
    }
  }
});
