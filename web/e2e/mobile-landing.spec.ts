import AxeBuilder from '@axe-core/playwright';
import {expect,test} from '@playwright/test';
test.use({isMobile:true,hasTouch:true});
test('phone landing keeps its CTA and stacked demo readable with reduced motion',async({page},info)=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const [width,height] of [[320,568],[390,844],[430,932]]) {
    await page.setViewportSize({width,height}); await page.goto('/');
    await expect(page.getByRole('heading',{level:1})).toBeVisible();
    const primary=page.locator('.actions .primary'); const action=await primary.boundingBox();
    expect(action!.height).toBeGreaterThanOrEqual(48);
    expect(action!.y+action!.height).toBeLessThan(height);
    await expect(primary).toHaveAttribute('href','/signup/');
    await expect(page.locator('.actions .quiet')).toHaveAttribute('href','#pricing');
    const paper=await page.locator('.hw-sheet').boundingBox();
    const controls=await page.locator('.hw-settings').boundingBox();
    expect(controls!.y).toBeGreaterThanOrEqual(paper!.y+paper!.height-1);
    expect(controls!.x+controls!.width).toBeLessThanOrEqual(width);
    await expect(page.getByRole('button',{name:'Static demo',exact:true})).toBeDisabled();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath('landing-'+width+'.png'),fullPage:true});
  }
});
test('mobile landing demo controls, navigation and colors work in both themes',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'no-preference'}); await page.goto('/');
  for(const colorScheme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme});
    const demo=page.getByRole('region',{name:'Sped-up typing demo'});
    await demo.getByRole('button',{name:'Pause demo',exact:true}).click();
    await expect(demo).toHaveAttribute('data-state','paused');
    await demo.getByRole('button',{name:'Resume demo',exact:true}).click();
    await expect(demo).toHaveAttribute('data-state','playing');
    await demo.getByLabel('Document',{exact:true}).selectOption('1');
    await expect(demo.locator('.platform')).toContainText('Microsoft Word');
    await demo.getByLabel('Rhythm',{exact:true}).selectOption('natural');
    await demo.getByLabel('Duration',{exact:true}).selectOption('0');
    const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    expect(result.violations.map(v=>v.id)).toEqual([]);
  }
  await page.locator('.hw footer').getByRole('link',{name:'Guides',exact:true}).click();
  await expect(page).toHaveURL(/\/guides\//);
});
