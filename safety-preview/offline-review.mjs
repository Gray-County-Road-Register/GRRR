import {readFileSync,writeFileSync} from "node:fs";

const page = readFileSync("safety/index.html","utf8");
const snapshot = JSON.parse(page.split('id="snapshot">')[1].split('</script>')[0]);
const h = snapshot.highways;
const flags = new Set(h.flagged);
const projects = [...h.projects].sort((a,b)=>(b.during?.length??-1)-(a.during?.length??-1));
const esc = v=>String(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const rows = projects.map(p=>`<tr>
<td><button type="button" data-project="${esc(p.id)}">${esc(p.route)} · ${esc(p.id)} ↗</button><span>${esc(p.title)}</span></td>
<td>${esc(p.limits)}<span>${p.start || "Start unknown"} – ${p.end || "end unknown"}</span></td>
<td>${p.prior?.length??"—"}</td><td>${p.during?.length??"—"}</td>
<td>${p.prior && p.prior.length+p.during.length ? (100*p.during.length/(p.prior.length+p.during.length)).toFixed(1)+"%" : "—"}</td>
<td>${p.during?.filter(i=>flags.has(i)).length??"—"}</td></tr>`).join("");
const report = `
<dialog id="compare" aria-labelledby="sheet-title">
 <div class="row"><b>GRAY COUNTY &nbsp; / &nbsp; ${h.checkedAt.slice(0,10)}</b><button id="close-sheet">Close ×</button></div>
 <h2 id="sheet-title">Highway projects and crashes</h2>
 <p>Choose a project to open its time filters. Each row compares the project period with the same number of days immediately before it. Both counts use state-system crashes within 100 m. Share is During divided by Before plus During. Flagged counts only those during the project that KDOT coded for work zones.</p>
 ${h.us50 ? `<p class="corridor"><button data-project="KA-2383-01">US-50 east of Cimarron ↗</button> &nbsp; The separate corridor screen found ${h.us50.length} crashes, ${h.us50.filter(i=>flags.has(i)).length} flagged, between county engineer reports. The actual project end is unknown.</p>` : ""}
 <p>This table uses all years, hours and severities. A dash means missing coverage or no denominator. Rows can overlap. Traffic and season can change, so a difference in counts alone cannot establish risk or cause.</p>
 <div class="table-wrap"><table>
 <thead><tr><th>Route and project</th><th>Limits and dates</th><th>Before</th><th>During</th><th>Share</th><th>Flagged</th></tr></thead>
 <tbody>${rows}</tbody></table></div>
 <small>KA-4454-01 covers only the two supplied US-50 line sections. KDOT labels KA-4402-01 as Haskell County, though its measured route lies in Gray County.</small>
</dialog>
`;
const css=`
#sheet-open{background:#ffdf88;padding:9px 14px;border-radius:6px;font-size:14px;line-height:1.2;color:#153d34}
#compare{max-height:90dvh;width:min(940px,96vw);padding:18px 24px 25px;border:none;border-radius:12px;color:#243e36;background:#fffefa;box-shadow:0 10px 60px #11362d44}
#compare::backdrop{background:#162d25aa}
#compare .row{font-size:11px;color:#436457;letter-spacing:.09em}
#compare h2{font-size:25px;margin:6px 0;letter-spacing:-.6px}
#compare p,#compare small{font-size:13px;margin:9px 0;display:block}
#compare button{font-size:14px;text-decoration:underline;text-underline-offset:3px;text-align:left}
#compare .corridor{padding:11px 13px;background:#f2eaf8;border-left:4px solid #805296}
.table-wrap{max-height:49dvh;overflow:auto}
#compare table{border-collapse:collapse;font-size:13px;width:100%;font-variant-numeric:tabular-nums;text-align:left}
#compare th{position:sticky;top:0;background:#164438;color:white;font-weight:600}
#compare th,#compare td{padding:10px 8px}
#compare td{border-bottom:1px solid #d6e0da}
#compare td:first-child{width:25%}
#compare tr:nth-child(even){background:#f1f5ee}
#compare td span{display:block;font-size:12px;color:#52695f;margin-top:3px}
#compare :is(td,th):nth-child(n+3){text-align:center;font-weight:bold}
#compare td:nth-child(5){background:#ffe6a769}
@media(max-width:660px){
 .brand span{display:none}
 #compare{padding:13px}
 #compare h2{font-size:21px}
 #compare table,#compare tbody,#compare td{display:block}
 #compare thead{display:none}
 #compare tr{display:grid;grid-template-columns:repeat(4,1fr);padding:8px 4px}
 #compare tr td{border:0;padding:4px}
 #compare td:nth-child(-n+2){width:auto;grid-column:1/-1}
 #compare td:nth-child(n+3)::before{display:block;color:#4b645d;font-size:11px;font-weight:500}
 #compare td:nth-child(3)::before{content:"Before"}
 #compare td:nth-child(4)::before{content:"During"}
 #compare td:nth-child(5)::before{content:"Share"}
 #compare td:nth-child(6)::before{content:"Flagged"}
 .table-wrap{max-height:none}
}`;
function comparison(){
 const get = id=>document.getElementById(id);
 const sheet = get("compare");
 get("sheet-open").onclick=()=>sheet.showModal();
 get("close-sheet").onclick=()=>sheet.close();
 sheet.onclick=e=>{
   const id=e.target.dataset.project;
   if (!id) return;
   sheet.close();
   get("reset").click();
   get("highway-layer").click();
   get("highway-project").value=id;
   get("highway-project").dispatchEvent(new Event("change"));
   if (get("open-filters").offsetWidth) get("open-filters").click();
   get("highway-layer").scrollIntoView({block:"nearest"});
 };
}
const html=page.replace(/<title>[^<]+<\/title>/,"<title>Gray County | Highway work and crash comparison</title>")
  .replace(/<a id="back"[\s\S]*?<\/header>/,'<button id="sheet-open" type="button">Compare projects ↗</button></header>')
  .replace('</style>',()=>css+'\n</style>')
  .replace('<main id="safety-view">',()=>report+'<main id="safety-view">')
  .replace('const parts = location.hash.split("/")','const parts = (location.hash || "#work-zones").split("/")')
  .replace('</body>',()=>'<script>('+comparison.toString()+')()</script></body>');
if(!html.includes("sheet-open") || !html.includes('location.hash || "#work-zones"') || html.includes('id="simulator-link"'))throw Error("Template mismatch");
writeFileSync(process.argv[2],html);
