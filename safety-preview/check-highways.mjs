import {supplement} from "./highways.mjs";
import {readFileSync} from "node:fs";
const data = JSON.parse(readFileSync("safety-preview/release.json"));
const hw = await supplement(data);
for(const p of hw.projects)console.log("WINDOW",p.id,JSON.stringify({during:p.during,prior:p.prior}));
console.log("SUMMARY",JSON.stringify({...hw,projects:undefined}));
