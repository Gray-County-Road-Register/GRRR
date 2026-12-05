import assert from "node:assert/strict";
import fs from "node:fs";
const css=fs.readFileSync("style.css","utf8"),html=fs.readFileSync("index.html","utf8"),app=fs.readFileSync("app.js","utf8");
const theme=css.slice(css.indexOf("/* GRRR High Plains"),css.indexOf("/* Photoreal landscape"));
assert(theme.length>0&&Buffer.byteLength(theme)<10000);
assert(!/@import|url\(|@font-face|animation:|backdrop-filter:/.test(theme));
assert(theme.includes("radial-gradient")&&theme.includes("--orange:")&&theme.includes("--grass:")&&theme.includes("--yellow:"));
for(const category of ["surface","drainage","traffic","maintenance","improvement","safety"])assert(theme.includes("[data-category="+category+"]"));
assert(app.includes("item.dataset.category=r.category"));
assert(html.includes("style.css?v=20261205u")&&html.includes('src="grrr-logo.jpg"'));
const rgb=h=>h.match(/[0-9a-f]{2}/gi).map(v=>{const s=parseInt(v,16)/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4});
const lum=h=>rgb(h).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
for(const [a,b] of [["29332b","fffef9"],["505a50","fffef9"],["ffffff","426625"],["292d24","f39a39"],["365c28","fffef9"],["ffffff","466b83"],["453a24","fff6ce"]])assert(contrast(a,b)>=4.5,a+" / "+b+" contrast "+contrast(a,b));
console.log("PASS: lightweight CSS-only theme, semantic accents, cache version, artwork and representative WCAG AA text contrast");


const layout=css.slice(css.indexOf("/* Photoreal landscape"));
const files=["grrr-hero.jpg","grrr-grass.jpg","grrr-aggregate.jpg"];
let assetBytes=0;for(const name of files){const b=fs.readFileSync(name);assetBytes+=b.length;assert.equal(b[0],255);assert.equal(b[1],216);assert.equal(b[b.length-2],255);assert.equal(b[b.length-1],217);assert(b.length>4000);}
assert(assetBytes<220000,"New photo assets exceed 220 KB");
assert(html.includes('srcset="grrr-hero.jpg"')&&layout.includes('url("grrr-grass.jpg")')&&layout.includes('url("grrr-aggregate.jpg")'));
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
