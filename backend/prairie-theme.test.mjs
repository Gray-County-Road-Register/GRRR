import assert from "node:assert/strict";
import fs from "node:fs";
const css=fs.readFileSync("style.css","utf8"),html=fs.readFileSync("index.html","utf8"),app=fs.readFileSync("app.js","utf8");
const theme=css.slice(css.indexOf("/* GRRR High Plains"),css.indexOf("/* Road surface textures"));
assert(theme.length>0&&Buffer.byteLength(theme)<10000);
assert(!/@import|url\(|@font-face|animation:|backdrop-filter:/.test(theme));
assert(theme.includes("radial-gradient")&&theme.includes("--orange:")&&theme.includes("--grass:")&&theme.includes("--yellow:"));
for(const category of ["surface","drainage","traffic","maintenance","improvement","safety"])assert(theme.includes("[data-category="+category+"]"));
assert(app.includes("item.dataset.category=r.category"));
assert(html.includes("style.css?v=20261205r")&&html.includes('src="grrr-logo.jpg"'));
const rgb=h=>h.match(/[0-9a-f]{2}/gi).map(v=>{const s=parseInt(v,16)/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4});
const lum=h=>rgb(h).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
for(const [a,b] of [["29332b","fffef9"],["505a50","fffef9"],["ffffff","426625"],["292d24","f39a39"],["365c28","fffef9"],["ffffff","466b83"],["453a24","fff6ce"]])assert(contrast(a,b)>=4.5,a+" / "+b+" contrast "+contrast(a,b));
console.log("PASS: lightweight CSS-only theme, semantic accents, cache version, artwork and representative WCAG AA text contrast");

const surfaces=css.slice(css.indexOf("/* Road surface textures"));
const names=["aggregate.svg","cracked-asphalt.svg"];
let size=Buffer.byteLength(surfaces);
for(const name of names){
 const asset=fs.readFileSync("textures/"+name,"utf8");size+=Buffer.byteLength(asset);
 assert(asset.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
 assert(!/<script|<filter|<image|<foreignObject|href=|<animate/i.test(asset));
 assert(surfaces.includes('url("textures/'+name+'")'));
}
assert(size<20000,"Surface styling and assets exceed 20 KB");
assert.deepEqual([...new Set([...surfaces.matchAll(/url\("([^"]+)"\)/g)].map(x=>x[1]))].sort(),names.map(n=>"textures/"+n).sort());
assert(!/@import|@font-face|animation:|backdrop-filter:/.test(surfaces));
assert(html.includes('name="theme-color" content="#30332e"'));
assert(contrast("ffffff","454943")>=4.5);
console.log("PASS: two self-hosted vector surface textures, bounded payload "+size+" bytes, static backgrounds and readable header");
