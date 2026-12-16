import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const browser = await chromium.launch({executablePath:'/usr/bin/google-chrome'});
try {
  for (const width of [390,1280]) {
    const page = await browser.newPage({viewport:{width,height:850}});
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.log('Error',e.message)});
    await page.route('**/*',async r=>{
      const url=new URL(r.request().url());
      if(url.hostname==='127.0.0.1')return r.continue();
      if(url.hostname==='unpkg.com')return r.fulfill({path:'safety-preview/node_modules/leaflet/dist/'+url.pathname.split('/').at(-1),headers:{'Access-Control-Allow-Origin':'*'}});
      return r.abort();
    });
    await page.goto("http://127.0.0.1:8241/index.html#explore");
    await page.waitForFunction(()=>!document.querySelector('#highway-toggle').disabled,null,{timeout:12000});
    await page.locator('#highway-toggle').check();
    await page.waitForSelector('#highway-project option[value="project:KA-6631-01"]',{state:'attached',timeout:7000});
    const choose=async choice=>page.locator('#highway-project').selectOption(choice);
    await choose('project:KA-6631-01');
    assert.match(await page.locator('#highway-info').innerText(),/9 state-system crashes/);
    const link=await page.locator('#highway-compare').getAttribute('href');
    assert.equal(link,'safety/#work-zones/KA-6631-01');
    assert.equal(await page.locator('.leaflet-highwayHistory-pane path').count(),2);
    await choose('project:KA-2383-01');
    assert.match(await page.locator('#highway-info').innerText(),/12 nearby/);
    assert.equal(await page.locator('.leaflet-highwayHistory-pane path').count(),4);
    const box=await page.locator('#highway-project').boundingBox();
    assert.ok(box.x+box.width<=width+1,JSON.stringify(box));
    await page.locator('#highway-toggle').uncheck();
    assert.equal(await page.locator('.leaflet-highwayHistory-pane path').count(),0);
    await page.goto('http://127.0.0.1:8241/'+link);
    assert.equal(await page.locator('#total').innerText(),'9');
    assert.equal(await page.locator('#highway-project').inputValue(),'KA-6631-01');
    const box2=await page.locator('#highway-project').boundingBox();
    assert.ok(box2 && box2.x+box2.width<=width+1,JSON.stringify(box2));
    await page.locator('#highway-show').selectOption('prior');
    assert.equal(await page.locator('#total').innerText(),'1');
    await page.locator('#highway-project').selectOption('KA-2383-01');
    assert.equal(await page.locator('#total').innerText(),'12');
    await page.locator('#highway-show').selectOption('reportFlags');
    assert.equal(await page.locator('#total').innerText(),'8');
    if(width<760)await page.locator('#close-filters').click();
    await page.waitForTimeout(300);
    assert.deepEqual(errors,[]);
    console.log('Both maps passed at width',width);
    await page.goto("http://127.0.0.1:8241/review.html");
    assert.equal(await page.locator("#total").innerText(),"19");
    if(width<760)await page.locator("#close-filters").click();
    await page.locator("#sheet-open").click({timeout:3000});
    assert.equal(await page.locator("#compare tbody tr").count(),26);
    await page.locator('[data-project="KA-6631-01"]').click({timeout:3000});
    assert.equal(await page.locator("#total").innerText(),"9");
    assert.deepEqual(errors,[]);
    console.log('Portable comparison passed',width);
    await page.close();
  }
} finally {await browser.close()}