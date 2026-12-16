import {supplement} from "./highways.mjs";
import {readFileSync} from "node:fs";
const data = JSON.parse(readFileSync("safety-preview/release.json"));
const hw = await supplement(data);
console.log("MATCHES",JSON.stringify(hw.projects.map(({during,prior,...p})=>p)) === JSON.stringify(data.highways.projects.map(({during,prior,...p})=>p)));
for(const p of hw.projects)console.log("WINDOW",p.id,JSON.stringify({during:p.during,prior:p.prior}));
console.log("SUMMARY",JSON.stringify({...hw,projects:undefined}));
