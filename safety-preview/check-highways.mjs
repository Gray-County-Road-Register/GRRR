import {readFileSync,writeFileSync} from 'node:fs';
const page = readFileSync('safety/index.html','utf8');
function test(){
 const $=id=>document.getElementById(id);
 const checks=[];
 function verify(condition,msg){if(!condition)throw Error(msg); checks.push(msg)}
 function choose(id,key){const item=$(id);item.value=key;item.dispatchEvent(new Event('change'))}
 function count(n){verify($("total").textContent===n.toLocaleString('en-US'),"Expected "+n+", got "+$("total").textContent)}
 try{
 count(19);
 verify($('highway-layer').checked,"Hash enters highway mode");
 verify(document.documentElement.scrollWidth<=innerWidth,"Layout fits");
 verify($('highway-project').options.length===27,"26 projects");
 choose('highway-show','during');count(24);
 choose('highway-show','both');count(4);
 choose('year','2025');count(1);
 $('heat').click();count(1);
 choose('highway-project','KA-6631-01');count(9);
 $('points').click();choose('highway-show','prior');count(1);
 choose('highway-show','both');count(0);
 choose('highway-project','KA-2383-01');count(12);choose('highway-show','reportFlags');count(8);choose('highway-show','context');count(12);
 verify($('highway-description').textContent.includes('Incomplete'),'Missing end date');
 $('toggle').click();count(0);$('toggle').click();count(12);
 $('reset').click();count(1007);
 verify(!$('highway-layer').checked && $('highway-controls').hidden,"Reset clears highway filters");
 $('highway-layer').click();count(19);
 verify($('highway-project').getBoundingClientRect().right<=innerWidth,'Chooser fits');
 document.body.textContent="GRRR_PASS "+innerWidth+" "+checks.length;
 }catch(e){document.body.textContent="GRRR_ERROR "+checks.length+" "+String(e)+" "+e.stack}
}
writeFileSync('smoke.html',page.replace('<body>','<body><script>window.onerror=function(e){document.title="ERROR"+e}</script>').replace('</body>', '<script>setTimeout('+test.toString()+',600)</script></body>'));