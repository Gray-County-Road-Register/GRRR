import {supplement} from "./highways.mjs";
import {readFileSync} from "node:fs";
const data = JSON.parse(readFileSync("safety-preview/release.json"));
const hw = await supplement(data);
for (const {during,prior,...p} of hw.projects) {
  const prev = data.highways.projects.find(row=>row.id===p.id);
  const {during:old,prior:before,...location}=prev;
  if(JSON.stringify(location)!==JSON.stringify(p)) throw Error("Project geometry or dates changed");
  console.log("WINDOW",p.id,JSON.stringify({during,prior}));
}
console.log("SUMMARY",JSON.stringify({...hw,projects:undefined,study:undefined}));
console.log("SHIFT",JSON.stringify(Object.entries(Object.groupBy(hw.study.calendar,r=>r[2])).map(([k,v])=>[k,v.length])));
for (let i=0;i<hw.study.calendar.length;i+=100)console.log("TIME",JSON.stringify(hw.study.calendar.slice(i,i+100)));
for(const [key,rows] of Object.entries(hw.study.lines))console.log("NEAR",key,JSON.stringify(rows));