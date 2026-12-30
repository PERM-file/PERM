import { describe, expect, it } from 'vitest';
import { guideSteps } from '../src/guide';
import { SCENES } from '../src/guide-scenes';

const offers = [true, false].flatMap((pocket) => [true, false].flatMap((swap) => [true, false].map((payments) => ({ pocket, swap, payments }))));

describe('the guide', () => {
  it.each(['perm', 'wiki'] as const)('explains %s in five steps, each with a picture', (site) => {
    for (const offer of offers) {
      const steps = guideSteps({ site, ...offer });
      expect(steps).toHaveLength(5);
      for (const step of steps) {
        const scenes = step.choices?.map((c) => c.scene) ?? [step.scene!];
        for (const name of scenes) expect(SCENES[name].say).toBeTruthy();
      }
      expect(steps[3]!.title).toBe('pay the network');
    }
  });

  it('only offers what the site has', () => {
    const pay = (o: { pocket: boolean; swap: boolean; payments: boolean }) => JSON.stringify(guideSteps({ site: 'wiki', ...o })[3]);
    expect(pay({ pocket: true, swap: true, payments: true })).toContain('SOL is swapped on the way');
    expect(pay({ pocket: true, swap: false, payments: true })).not.toContain('SOL is swapped');
    expect(pay({ pocket: false, swap: false, payments: true })).not.toContain('pocket');
    expect(pay({ pocket: true, swap: true, payments: false })).toContain('opens soon');
  });
});
