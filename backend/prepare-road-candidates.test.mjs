import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'grrr-road-qc-'));
const file=path.join(temp,'input.json');
function feature(id,county='GRAY',coords=[[-100.4,37.7],[-100.4,37.71]]){return {type:'Feature',properties:{NGSEGID:id,COUNTY_L:county,COUNTY_R:'FORD',LABEL:'QC Road'},geometry:{type:'LineString',coordinates:coords}};}
function execute(features){fs.writeFileSync(file,JSON.stringify({type:'FeatureCollection',features}));return spawnSync(process.execPath,['backend/prepare-road-candidates.mjs',file],{encoding:'utf8'});}
try{
 const valid=execute([feature('qc-2'),feature('qc-1'),feature('outside','FINNEY')]);assert.equal(valid.status,0,valid.stderr);
 const out=JSON.parse(valid.stdout);assert.equal(out.candidate_count,2);assert.deepEqual(out.records.map(x=>x.segment_id),['ng911:qc-1','ng911:qc-2']);assert(out.records.every(x=>x.active===false&&x.review_status==='unverified'));
 assert.notEqual(execute([feature('same'),feature('same')]).status,0);
 assert.notEqual(execute([feature('bad','GRAY',[[300,37.7],[-100,37.8]])]).status,0);
 assert.notEqual(execute([feature('','GRAY')]).status,0);
 assert.notEqual(execute([feature('none','FINNEY')]).status,0);
 console.log('PASS: valid filter/sort, inactive status, duplicate, invalid coordinate, missing ID, no coverage');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
