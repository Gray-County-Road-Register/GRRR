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
    const sel=(id,v)=>page.locator('#'+id).selectOption(v);
    const check=async(n,pct)=>{
      assert.equal(await page.locator('#total').innerText(),String(n));
      assert.equal(await page.locator('#study-share').innerText(),pct);
    };
    await check(10,'90.0%');
    assert.equal(await page.locator('#highway-project').inputValue(),'KA-6631-01');
    const box2=await page.locator('#highway-project').boundingBox();
    assert.ok(box2 && box2.x+box2.width<=width+1,JSON.stringify(box2));
    await sel('highway-show','during'); await check(9,'90.0%');
    await page.locator('#highway-show').selectOption('prior');
    assert.equal(await page.locator('#total').innerText(),'1');
    await page.locator('#highway-project').selectOption('KA-2383-01');
    await check(19,'63.2%');
    await sel('highway-show','both');await check(8,'63.2%');
    await sel('highway-project','');await check(39,'61.5%');
    await sel('study-period','triple');await check(57,'42.1%');
    await sel('study-radius','500');await check(74,'37.8%');
    await sel('study-radius','100');
    await sel('study-period','calendar');await check(539,'4.5%');
    await page.locator('#study-from').fill('2024-01');await page.locator('#study-to').fill('2024-12');
    await check(50,'20.0%');
    for(const id of ['study-from','study-to','study-shift','study-radius','study-period','highway-project']){
       const rect=await page.locator('#'+id).boundingBox();
       assert.ok(rect.x>=0 && rect.x+rect.width<=width+1,id+' overflow');
    }
    await sel('study-shift','1');await check(14,'14.3%');
    await sel('highway-show','during');await check(2,'14.3%');
    await page.locator('#study-from').fill('2025-01');await check(0,'—');
    assert.match(await page.locator('#study-info').innerText(),/start month/);
    await page.locator('#study-full').click();
    await sel('study-shift','');await sel('study-period','pair');await check(39,'61.5%');
    await sel('year','2023');await check(2,'0.0%');
    await sel('year','2019');await check(0,'—');
    await sel('year','');
    await page.locator('#toggle').click();await check(0,'—');
    await page.locator('#classes input[value=fatal]').check();await check(2,'50.0%');
    await page.locator('#heat').click();await check(2,'50.0%');
    await page.locator('#reset').evaluate(b=>b.click());
    assert.equal(await page.locator('#total').innerText(),'1,007');
    if(width<760)await page.locator('#close-filters').click();
    await page.waitForTimeout(300);
    assert.deepEqual(errors,[]);
    console.log('Both maps passed at width',width);
    await page.goto("http://127.0.0.1:8241/review.html");
    await check(39,'61.5%');
    if(width<760)await page.locator("#close-filters").click();
    await page.locator("#sheet-open").click({timeout:3000});
    assert.equal(await page.locator("#compare tbody tr").count(),26);
    await page.locator('[data-project="KA-6631-01"]').click({timeout:3000});
    await check(10,'90.0%');
    assert.deepEqual(errors,[]);
    console.log('Portable comparison passed',width);
    await page.close();
  }
} finally {await browser.close()}