import { expect, test } from '@playwright/test';

const host = (project: string) => 'http://127.0.0.1:'+(project==='mobile'?'3131':'3129');
test('Casual pairs real browser contexts, requires acceptance, and opens a shared round', async ({browser,viewport,isMobile},info) => {
  const base=host(info.project.name);
  const context={viewport,isMobile,hasTouch:isMobile};
  const first = await browser.newContext(context);
  const second = await browser.newContext(context);
  try {
    const a = await first.newPage();
    const b = await second.newPage();
    await Promise.all([a.goto(base+'/matchmaking'),b.goto(base+'/matchmaking')]);
    await a.getByLabel('Casual display name').fill('Pollen One');
    await b.getByLabel('Casual display name').fill('Pollen Two');
    await Promise.all([a.getByRole('button',{name:'Join Casual',exact:true}).click(),b.getByRole('button',{name:'Join Casual',exact:true}).click()]);
    await Promise.all([a.getByRole('button',{name:'Accept match'}).click(),b.getByRole('button',{name:'Accept match'}).click()]);
    await Promise.all([expect(a.getByRole('textbox',{name:'Your answer'})).toBeVisible({timeout:15_000}),expect(b.getByRole('textbox',{name:'Your answer'})).toBeVisible({timeout:15_000})]);
    expect(new URL(a.url()).pathname).toBe(new URL(b.url()).pathname);
    expect(await a.getByRole('heading',{level:1}).textContent()).toBe(await b.getByRole('heading',{level:1}).textContent());
    await b.reload();
    await expect(b.getByRole('textbox',{name:'Your answer'})).toBeVisible();
  } finally {
    await Promise.all([first.close(),second.close()]);
  }
});

test('leaderboards render public filters and empty data without invented scores',async({page},info)=>{
  await page.goto(host(info.project.name)+'/leaderboards');
  await expect(page.getByRole('heading',{name:'Global leaderboards'})).toBeVisible();
  await expect(page.getByText('No public players to show yet.')).toBeVisible();
  await page.getByRole('combobox',{name:'Leaderboard',exact:true}).selectOption('mastery');
  await page.getByRole('combobox',{name:'Category',exact:true}).selectOption('Equipment');
  await expect(page.getByRole('columnheader',{name:'Accuracy'})).toBeVisible();
  await page.getByRole('link',{name:'Rank divisions'}).click();
  await expect(page.getByText('Supreme Beekeeper',{exact:true})).toBeVisible();
});

test('Ranked requires verified accounts and assigns both accepted players to the ranked lobby',async({browser,viewport,isMobile},info)=>{
  const base=host(info.project.name);
  const context={viewport,isMobile,hasTouch:isMobile};
  const [first,second]=await Promise.all([browser.newContext(context),browser.newContext(context)]);
  try {
    const [a,b]=await Promise.all([first.newPage(),second.newPage()]);
    await a.goto(base+'/matchmaking');
    await a.getByRole('button',{name:'Join Ranked'}).click();
    await expect(a.getByRole('main').getByRole('alert')).toContainText('verified account');
    await Promise.all([a,b].map(async (page,index)=>{
      const response=await page.request.post(base+'/api/account/auth',{
        headers:{Origin:base},data:{action:'login',email:`rank${index}@example.test`,password:'test-fixture-passphrase'},
      });
      expect(response.ok()).toBe(true);
      await page.goto(base+'/matchmaking');
      await page.getByRole('button',{name:'Join Ranked'}).click();
      await page.getByRole('button',{name:'Accept match'}).click();
    }));
    await Promise.all([expect(a.getByText('RANKED',{exact:true})).toBeVisible(),expect(b.getByText('RANKED',{exact:true})).toBeVisible()]);
    await Promise.all([a,b].map(page=>expect(page).toHaveURL(/\/matchmaking\/[0-9a-f-]{36}$/)));
    expect(a.url()).toBe(b.url());
    await expect(a.getByRole('button',{name:'Leave room'})).toBeVisible();
    await a.getByRole('button',{name:'Leave room'}).click();
    await expect(a.getByRole('heading',{name:'Leave this ranked match?'})).toBeVisible();
    await expect(a.getByText(/10-minute ranked cooldown/)).toBeVisible();
  } finally {
    await Promise.all([first.close(),second.close()]);
  }
});
