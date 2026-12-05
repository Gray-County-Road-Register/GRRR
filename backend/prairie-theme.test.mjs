import assert from "node:assert/strict";
import fs from "node:fs";
const css=fs.readFileSync("style.css","utf8"),html=fs.readFileSync("index.html","utf8"),app=fs.readFileSync("app.js","utf8");
const theme=css.slice(css.indexOf("/* GRRR High Plains"),css.indexOf("/* Photoreal landscape"));
assert(theme.length>0&&Buffer.byteLength(theme)<10000);
assert(!/@import|url\(|@font-face|animation:|backdrop-filter:/.test(theme));
assert(theme.includes("radial-gradient")&&theme.includes("--orange:")&&theme.includes("--grass:")&&theme.includes("--yellow:"));
for(const category of ["surface","drainage","traffic","maintenance","improvement","safety"])assert(theme.includes("[data-category="+category+"]"));
assert(app.includes("item.dataset.category=r.category"));
assert(html.includes("style.css?v=20261205ac")&&html.includes('src="grrr-prairie-dashboard-header-hd.jpg?v=20261205ac"'));
const rgb=h=>h.match(/[0-9a-f]{2}/gi).map(v=>{const s=parseInt(v,16)/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4});
const lum=h=>rgb(h).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
for(const [a,b] of [["29332b","fffef9"],["505a50","fffef9"],["ffffff","426625"],["292d24","f39a39"],["365c28","fffef9"],["ffffff","466b83"],["453a24","fff6ce"]])assert(contrast(a,b)>=4.5,a+" / "+b+" contrast "+contrast(a,b));
console.log("PASS: lightweight CSS-only theme, semantic accents, cache version, artwork and representative WCAG AA text contrast");


const layout=css.slice(css.indexOf("/* Photoreal landscape"));
const files=["grrr-prairie-dashboard-header-hd.jpg"];
let assetBytes=0;for(const name of files){const b=fs.readFileSync(name);assetBytes+=b.length;assert.equal(b[0],255);assert.equal(b[1],216);assert.equal(b[b.length-2],255);assert.equal(b[b.length-1],217);assert(b.length>4000);}
assert(assetBytes<200000,"Active header asset exceeds 200 KB");
assert(html.includes('src="grrr-prairie-dashboard-header-hd.jpg?v=20261205ac"')&&layout.includes('url("grrr-grass.jpg")')&&layout.includes('url("grrr-aggregate.jpg")'));
assert(layout.includes("header.landscape-header::after{content:none}")&&layout.includes("margin-top:-10px"));
for(const id of ["stat-roads","stat-observations","stat-photos","nav-map","nav-observations","find-road"])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
assert(!/@import|@font-face|animation:|backdrop-filter:/.test(layout));
assert(contrast("ffffff","a44a10")>=4.5);
const {default:vm}=await import("node:vm");
const from=app.indexOf("function updateRegistryStats()"),to=app.indexOf("function setView(list)",from);
assert(from>=0&&to>from);
const elements={};const $=id=>elements[id]??=( {textContent:""} );
const state={roadReady:false,roads:[],recordsLoaded:false,records:[],recordError:false};
const ctx=vm.createContext({state,$});
const update=vm.runInContext(app.slice(from,to)+"\nupdateRegistryStats",ctx);
update();assert.equal($("stat-roads").textContent,"—");assert.equal($("stat-observations").textContent,"—");
state.roadReady=true;state.roads=Array(1985);state.recordsLoaded=true;state.records=[{has_approved_photo:true},{has_approved_photo:false}];update();assert.equal($("stat-roads").textContent,"1,985");assert.equal($("stat-observations").textContent,"2");assert.equal($("stat-photos").textContent,"1");
state.recordError=true;state.roadReady=false;state.roadError=true;update();assert.equal($("stat-roads").textContent,"Unavailable");assert.equal($("stat-observations").textContent,"Unavailable");assert.equal($("stat-photos").textContent,"Unavailable");
console.log("PASS: photographic assets within "+assetBytes+" bytes; live counts, navigation targets and grass overlay");

const display=html.match(/<div class="map-display-row">([\s\S]*?)<\/div>/)?.[1]||"";
const ids=["road-labels","map-photos","photo-period","basemap"];
assert.deepEqual([...display.matchAll(/id="([^"]+)"/g)].map(m=>m[1]),ids);
for(const id of [...ids,"photo-custom-dates","photo-from","photo-to","photo-filter-error"])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
assert(display.includes('id="map-photos" checked> Show photos'));
assert(!display.includes('id="locate"')&&!display.includes('id="photo-location"'));
assert(css.includes(".map-display-row{display:flex;flex-wrap:wrap"));
console.log("PASS: compact map display settings remain grouped in order, with unchanged control IDs and separate custom dates");

const sidebar=html.slice(html.indexOf('<aside class="overview-sidebar"'),html.indexOf("</aside>",html.indexOf('<aside class="overview-sidebar"')));
assert(sidebar.indexOf('id="stats-title"')<sidebar.indexOf('id="recent-title"')&&sidebar.indexOf('id="recent-title"')<sidebar.indexOf('id="legend-title"'));
for(const id of ["recent-card","recent-status","recent-road","recent-category","recent-dates","recent-photo","recent-description","recent-position","recent-map","recent-all"])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
const {visibleRecords}=await import("../record-list.mjs");
const recentElements={};const get=id=>recentElements[id]??={textContent:"",hidden:false,disabled:false,dataset:{},children:[],replaceChildren(){this.children=[];},append(x){this.children.push(x);}};
const recentState={roads:[],roadReady:false,roadError:false,layer:null,records:[],recordsLoaded:false,recordError:false};
let photoLoads=0;const recentCtx=vm.createContext({updateDuplicateReport:()=>{},state:recentState,$:get,visibleRecords,roadName:r=>"Road "+r.segment_id,seg:r=>r.segment_id,photoControl:(r,p,auto)=>{assert.equal(r.has_approved_photo,true);assert.equal(auto,true);photoLoads++;p.append({photo:r.id});},node:(tag,textContent)=>({tag,textContent})});
const startRecent=app.indexOf("let recentObservation=null;"),endRecent=app.indexOf('$("recent-map").addEventListener',startRecent);
assert(startRecent>=0&&endRecent>startRecent);
const renderRecent=vm.runInContext(app.slice(startRecent,endRecent)+"\nrenderRecentObservation",recentCtx);
renderRecent();assert.equal(get("recent-card").hidden,true);assert.match(get("recent-status").textContent,/Loading/);
recentState.recordsLoaded=true;renderRecent();assert.match(get("recent-status").textContent,/No published/);
recentState.records=[{id:"a",segment_id:"A",category:"surface",condition:"good",description:"Older approval",position:"A",observed_on:"2026-12-04",published_on:"2026-12-04T12:00:00Z",has_approved_photo:true},{id:"b",segment_id:"B",category:"drainage",condition:"poor",description:"Newest approval",position:"B",observed_on:"2026-11-30",published_on:"2026-12-05T12:00:00Z",has_approved_photo:true}];
renderRecent();assert.equal(get("recent-card").hidden,false);assert.equal(get("recent-description").textContent,"Newest approval");assert.equal(photoLoads,1);assert.equal(get("recent-photo").children[0].photo,"b");assert.equal(get("recent-map").disabled,true);
recentState.roads=[{segment_id:"B"}];recentState.roadReady=true;recentState.layer={};renderRecent();assert.equal(get("recent-road").textContent,"Road B");assert.equal(get("recent-map").disabled,false);assert.equal(photoLoads,1);
recentState.records.push({id:"c",segment_id:"C",category:"maintenance",condition:"unknown",description:"Text only",position:"C",observed_on:"2026-12-01",published_on:"2026-12-05T13:00:00Z",has_approved_photo:false});renderRecent();assert.equal(get("recent-description").textContent,"Text only");assert.equal(photoLoads,1);assert.match(get("recent-photo").children[0].textContent,/No photograph/);
recentState.recordError=true;renderRecent();assert.equal(get("recent-card").hidden,true);assert.match(get("recent-status").textContent,/could not be loaded/);
console.log("PASS: latest publication, single approved photo, road-load updates without duplicate image fetches, text-only and empty/error states");

const {duplicateReportEmail,MODERATION_EMAIL}=await import("../duplicate-report.mjs");
const rid="08a12345-1234-4321-9876-123456789abc";
assert.equal(duplicateReportEmail(null),null);assert.equal(duplicateReportEmail({id:"bad"}),null);
const draft=new URL(duplicateReportEmail({id:rid,segment_id:"A",observed_on:"2026-12-04",published_on:"2026-12-05",category:"surface"},"Road 10\r\nBcc: another@example.com"));
assert.equal(draft.protocol,"mailto:");assert.equal(draft.pathname,MODERATION_EMAIL);assert.deepEqual([...draft.searchParams.keys()],["subject","body"]);
assert(draft.searchParams.get("body").includes(rid));assert(draft.searchParams.get("body").includes("Matching observation ID"));assert(!draft.searchParams.get("body").includes("\nBcc:"));
const duplicateStart=app.indexOf("function updateDuplicateReport("),duplicateEnd=app.indexOf("let recentObservation=null;",duplicateStart);
assert(duplicateStart>=0&&duplicateEnd>duplicateStart);
const link={hidden:true,removeAttribute(n){delete this[n];}},help={hidden:true};
const duplicateCtx=vm.createContext({$:id=>id==="recent-duplicate"?link:help,state:{roadReady:true},roadName:()=>"Road 10",duplicateReportEmail});
const bindDuplicate=vm.runInContext(app.slice(duplicateStart,duplicateEnd)+"\nupdateDuplicateReport",duplicateCtx);
bindDuplicate({id:rid});assert.equal(link.hidden,false);assert.equal(help.hidden,false);assert(link.href.includes(rid));bindDuplicate(null);assert.equal(link.hidden,true);assert.equal(help.hidden,true);assert.equal(link.href,undefined);
assert(html.includes('id="recent-duplicate" class="county-email-link" hidden>Report duplicate'));
console.log("PASS: duplicate reporting uses an explicit moderator email draft, includes record ID, prevents header injection, and clears stale report links");

const followStart=app.indexOf("function startPhotoFollowUp("),followEnd=app.indexOf("function openPhotoGroup(",followStart);
assert(followStart>=0&&followEnd>followStart);
const followElements={};const followGet=id=>followElements[id]??={value:"",max:"",textContent:"",scrollIntoView(){this.scrolled=true;}};
const followState={roadReady:true,reportRoad:null,reportCandidate:null,locationRequest:0,pickingReport:true,manualPin:true,map:{closePopup(){this.closed=true;}}};
const other={checked:false};let allowReplace=true,confirmCount=0,removed=0,alerts=0;
const followCtx=vm.createContext({$:followGet,state:followState,seg:r=>r.segment_id,submitting:false,evidenceBusy:false,evidenceBlob:null,document:{querySelector:s=>s.includes('value="other"')?other:other.checked?other:null},window:{alert(){alerts++;},confirm(){confirmCount++;return allowReplace;}},location:{hash:""},removeEvidence(){removed++;},proposeReportRoad(road){followState.reportCandidate={road,point:null};followGet("position").value="";}});
const follow=vm.runInContext(app.slice(followStart,followEnd)+"\nstartPhotoFollowUp",followCtx);
const source={id:rid,segment_id:"B",has_approved_photo:true,position:"West of intersection"},road={segment_id:"B"};
follow(source,road,true);assert.equal(followState.reportCandidate.road,road);assert.equal(followState.reportCandidate.point,null);assert.equal(followGet("position").value,source.position);assert.equal(other.checked,true);assert(followGet("description").value.includes(rid));assert.match(followGet("description").value,/still present/);assert.equal(followGet("date").value,followGet("date").max);assert.equal(followCtx.location.hash,"contribute");assert.equal(followState.map.closed,true);assert.equal(removed,1);
allowReplace=false;follow(source,road,false);assert.equal(confirmCount,1);assert.match(followGet("description").value,/still present/);assert.equal(removed,1);
allowReplace=true;follow(source,road,false);assert.match(followGet("description").value,/no longer present/);assert.equal(removed,2);
followCtx.submitting=true;follow(source,road,true);assert.equal(alerts,1);assert.equal(removed,2);followCtx.submitting=false;
follow({...source,has_approved_photo:false},road,true);follow(source,{segment_id:"C"},true);assert.equal(removed,2);
assert(app.includes('entry.append(photoFollowUpControls(r,road))'));assert(app.includes('[true,"Still there"],[false,"No longer there"]'));assert(app.includes('button.addEventListener("click",()=>startPhotoFollowUp(r,road,present))'));
const {buildPayload}=await import("../contribution.mjs");
const payload=buildPayload({choice:"other",segmentId:"B",date:followGet("date").value,position:followGet("position").value,description:followGet("description").value,attested:true,challenge:"fixture"});
assert.equal(payload.category,"other");assert.equal(payload.condition,"unknown");assert(payload.description.includes(rid));assert(payload.description.includes("no longer present"));
console.log("PASS: active-photo follow-up buttons, protected draft replacement, source ID, no invented coordinates, personal observation review, existing payload compatibility");

const grassNav=css.match(/header \.prairie-nav\{([^}]+)\}/)?.[1]||"";
assert(grassNav.includes('url("grrr-grass.jpg")'));
assert(grassNav.includes("background-size:100% 100%,auto 100%")&&grassNav.includes("border-bottom:0"));
assert(!grassNav.includes("#425a28")&&!grassNav.includes("#46512b"));
console.log("PASS: full-height prairie image without solid green navigation stripe");

const resolve=vm.runInContext("startObservationFollowUp",followCtx);
resolve({...source,has_approved_photo:false},road,false);
assert.equal(removed,3);assert.match(followGet("description").value,/reported issue has been resolved/);assert(followGet("description").value.includes(rid));assert.equal(followState.reportCandidate.point,null);
const recordsUI=app.slice(app.indexOf("function recordCard("),app.indexOf("function renderList("));
assert(recordsUI.includes('node("button","Resolved")'));
assert(recordsUI.includes('resolve.disabled=!state.roadReady||!road'));
assert(recordsUI.includes('resolve.addEventListener("click",()=>startObservationFollowUp(r,road,false))'));
assert(recordsUI.includes("actions.append(resolve)"));
console.log("PASS: resolved action for all published records, including text-only, reuses dated moderated follow-up without changing historical record");

assert(html.includes("Submissions are anonymous.")&&html.includes("No account, name or contact information required."));
assert(html.indexOf('class="anonymous-banner"')<html.indexOf('class="overview-layout"'));
assert(html.includes("Separate emails to the county or moderators may reveal your email address."));
assert(html.includes("Human verification and network-based abuse prevention apply."));
assert(app.includes("Submit anonymously — no account, name or contact information required."));
console.log("PASS: prominent anonymous submission notice and accurate privacy limitations");

const {createHash}=await import("node:crypto");assert.equal(createHash("sha256").update(fs.readFileSync("grrr-hero-corrected.jpg")).digest("hex"),"bd63b0940bda580d4ffe5adc02d81ca9f280a1b714d3bafd373392fdc8cff298","Upload the approved corrected roller image before merging");assert(html.includes('class="hero-brand-text"'));console.log("PASS: exact approved corrected roller asset verified");

assert.equal(createHash("sha256").update(fs.readFileSync("grrr-prairie-dashboard-header-hd.jpg")).digest("hex"),"7762dc8e22ef45326a68dab15614100721c4dbe9913798aa8adc038eff60cac8","Upload exact approved HD mockup header before merging");
assert(html.indexOf('id="stats-title"')<html.indexOf('id="explore"'));
assert(css.includes("grid-template-columns:minmax(0,1fr) minmax(0,1.85fr) minmax(0,1fr)"));
assert(css.includes("aspect-ratio:2400/325"));
for(const id of ["stat-observed-roads","stat-latest","recent-card","recent-map","recent-duplicate","map","map-view","list-workspace","report","submit-observation"])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
state.recordError=false;state.recordsLoaded=true;state.records=[{segment_id:"A",published_on:"2026-12-04T12:00:00Z"},{segment_id:"A",published_on:"2026-12-05T12:00:00Z"},{segment_id:"B",published_on:"2026-11-01T00:00:00Z"}];update();assert.equal($("stat-observed-roads").textContent,"2");assert.equal($("stat-latest").textContent,"2026-12-05");state.records=[];update();assert.equal($("stat-observed-roads").textContent,"0");assert.equal($("stat-latest").textContent,"None yet");state.recordError=true;update();assert.equal($("stat-latest").textContent,"Unavailable");
assert.deepEqual([...sidebar.matchAll(/data-dashboard-category="([^"]+)"/g)].map(x=>x[1]),["surface","drainage","safety","traffic","maintenance","improvement","other"]);
const dashboardStart=app.indexOf("function openDashboardObservations("),dashboardEnd=app.indexOf('$("recent-all").addEventListener',dashboardStart);
assert(dashboardStart>=0&&dashboardEnd>dashboardStart);
const dashboardElements={};const dashboardGet=id=>dashboardElements[id]??={value:"old",checked:true};let opened=false;const dashboardCtx=vm.createContext({$:dashboardGet,listLimit:99,setView:list=>{opened=list;}});
const openDashboard=vm.runInContext(app.slice(dashboardStart,dashboardEnd)+"\nopenDashboardObservations",dashboardCtx);
openDashboard("drainage");assert.equal(opened,true);assert.equal(dashboardGet("record-category").value,"drainage");assert.equal(dashboardGet("record-search").value,"");assert.equal(dashboardGet("record-photos").checked,false);assert.equal(dashboardGet("record-sort").value,"published");assert.equal(dashboardCtx.listLimit,30);openDashboard();assert.equal(dashboardGet("record-category").value,"");
console.log("PASS: exact HD mockup header, three-column dashboard, live distinct-road count and publication date, category navigation, preserved map and report controls");

const selection=app.slice(app.indexOf("const selectedRoadWidth="),app.indexOf("function selectRoad("));
const {roadStyle,nearbyRoad}=new Function("state","roadColor",selection+";return {roadStyle,nearbyRoad}")({
 layer:{eachLayer:visit=>[8,6,3].forEach(y=>visit({feature:y,closestLayerPoint:p=>({distance:Math.abs(p.y-y)})}))}
},()=>"road");
assert.deepEqual(roadStyle(true),{color:"#ffb32b",weight:12});
assert.deepEqual(roadStyle(false),{color:"road",weight:2.5});
assert.equal(nearbyRoad({y:7.8}),8);
assert.equal(nearbyRoad({y:-3}),3);
assert.equal(nearbyRoad({y:-3.1}),null);
console.log("PASS: 12px road highlight and nearest road within six screen pixels");
