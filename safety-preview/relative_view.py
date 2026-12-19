"""Offline, terrain-only profile viewer for the GRRR road pilot."""

import json
from html import escape
from math import isfinite


def _pack(report):
    """Display the supplied sensitivity run. Never infer a missing clearance."""
    def number(value):
        if type(value) not in (float, int) or not isfinite(value):
            raise ValueError("Expected a finite distance in feet")
        return value

    def limits(row):
        low, high = row["lowFt"], row["highFt"]
        if low is None and high is None:
            return [None, None]
        if number(low) > number(high):
            raise ValueError("Inverted elevation or clearance interval")
        return [low, high]

    length, radius = number(report["lengthFt"]), number(report["rangeFt"])
    if min(length, radius) <= 0:
        raise ValueError("Profile length and sensitivity allowance must be positive")
    profile, rays = [], []
    for row in report["profile"]:
        start, end = number(row["startFt"]), number(row["endFt"])
        if not 0 <= start < end <= length + 1e-6 or (profile and start < profile[-1][1] - 1e-6):
            raise ValueError("Invalid profile station order")
        profile.append([start, end, *limits(row)])
    if not profile or profile[0][0] != 0 or profile[0][2] is None:
        raise ValueError("Missing profile or west reference")
    if (abs(profile[-1][1]-length) > 1e-6 or
            any(a[1] != b[0] for a,b in zip(profile,profile[1:]))):
        raise ValueError("Terrain gaps must be explicit")
    for row in report["rays"]:
        direction = row["direction"]
        distance, offset = number(row["distanceFt"]), number(row["offsetFt"])
        if direction not in ("forward", "reverse") or offset < 0 or distance <= 0 or offset + distance > length + 1e-6:
            raise ValueError("Invalid ray geometry")
        low, high = limits(row)
        if low is not None and "baseLowFt" in row and "baseHighFt" in row:
            low, high = limits({"lowFt": row["baseLowFt"], "highFt": row["baseHighFt"]})
        elif low is not None:
            # Upstream clearance already includes the reported allowance.
            low, high = low + radius, high - radius
            if low > high + 1e-8:
                raise ValueError("Interval narrower than the reported sensitivity")
        rays.append([direction, distance, offset, low, high])
    if report.get("observerFt", 3.5) != 3.5 or report.get("targetFt", 2) != 2:
        raise ValueError("Expected 3.5 ft eye and 2 ft target")
    return length, radius, profile, rays


def evidence_note(checks, samples):
    """Quote only the evidence present in this run."""
    s = samples["summary"]
    if (checks["reportSHA256"] != samples["reportSHA256"] or checks["shortPairs"] != 20
            or s["failedTiles"] or s["tileCount"] != 10 or s["eligiblePairs"] != 12
            or s["singleCellZ"]["supported"] != 12 or s["bilinearZ"]["supported"] != 12
            or checks["observedPairSpacingFt"][1] >= 250 or checks["closestLongerPairFt"] <= 645):
        raise ValueError("Checkpoint sample is incomplete or has changed")
    a, b = checks["observedPairSpacingFt"]
    return (f'In the original project report, the largest discrepancy in elevation change was '
            f'{checks["maximumFt"]:.3f} ft across 20 pairs spaced {a:.0f}–{b:.0f} ft apart. '
            f'We checked 12 of those pairs on ten 1 m tiles. The largest discrepancies were '
            f'{s["singleCellZ"]["maximumFt"]:.3f} ft using individual cells and '
            f'{s["bilinearZ"]["maximumFt"]:.3f} ft using bilinear interpolation.')


def render(report: dict, offsets_dict: dict | None = None, evidence=None) -> str:
    """Render the central analysis, optionally with parallel grid profiles."""
    length, radius, profile, rays = _pack(report)
    def eye_rays(item, expected):
        if 'eyeRays' not in item:
            return []
        if item.get('eyeTargetFt') != 3.5:
            raise ValueError("Expected a 3.5 ft driver eye height")
        equal = _pack({**item, "rays": item["eyeRays"]})[3]
        if [r[:3] for r in equal] != [r[:3] for r in expected]:
            raise ValueError("Different line geometry for eye-to-eye comparison")
        return equal
    traces = {0: [profile, rays, eye_rays(report, rays)]}
    for offset, alt in (offsets_dict or {}).items():
        if type(offset) is not int or offset not in (-4, -2, 0, 2, 4):
            raise ValueError("Unexpected pilot offset")
        new_length, new_radius, profile, rows = _pack(alt)
        if (alt["roadId"] != report["roadId"] or abs(new_length - length) > 1e-6
                or new_radius != radius or alt.get("rasterSHA256") != report.get("rasterSHA256")
                or [r[:3] for r in rows] != [r[:3] for r in rays]):
            raise ValueError("Incompatible profile or ray sequence")
        equal = eye_rays(alt, rows)
        if bool(equal) != bool(traces[0][2]) or alt.get("lateralOffsetGridM", offset) != offset:
            raise ValueError("Missing scenario or inconsistent offset")
        if offset == 0 and traces[0] != [profile, rows, equal]:
            raise ValueError("Conflicting center profiles")
        traces[offset] = [profile, rows, equal]
    # Only the display fields are embedded. In particular, absolute Z values,
    # source paths, headers and the full upstream report stay out of this page.
    data = json.dumps([length, radius, traces], separators=(",", ":"), allow_nan=False)
    label = escape(str(report["roadLabel"]))
    road_id = escape(str(report["roadId"]))
    note = evidence_note(*evidence) if evidence else "No checkpoint comparison supplied."
    return (_PAGE.replace("@@DATA@@", data).replace("@@LENGTH@@", f"{length:,.1f}")
            .replace("@@OBSERVED@@", escape(note))
            .replace("@@ID@@", road_id)
            .replace("@@LABEL@@", label))


_PAGE = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>@@LABEL@@ · Relative terrain profile</title>
<style>
:root{--ink:#163830;--muted:#516861;--teal:#125d4e;--line:#d6dfd9;--blue:#225692;--paper:#fcfcf9}
*{box-sizing:border-box}
body{margin:0;background:#edf1ed;color:var(--ink);font:16px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1120px;margin:auto;padding:26px 28px 34px}
header,.row,.key,.controls,.intro{display:flex;align-items:center;flex-wrap:wrap;gap:12px 22px;justify-content:space-between}
header{padding-bottom:14px;border-bottom:1px solid #c9d6cf;font-size:13px}
header b{letter-spacing:.12em;text-transform:uppercase;color:var(--teal)}
header span{color:var(--muted)}
h1,h2,p,figure{margin:0}
h1{font-size:clamp(27px,4vw,40px);letter-spacing:-.04em;line-height:1.12;margin:24px 0 12px}
h2{font-size:20px;line-height:1.2;letter-spacing:-.025em}
p,small,footer,.key{color:var(--muted);font-size:14px}
.intro p{font-size:16px;max-width:70ch;flex:1 1 380px}.intro label{flex:1 1 165px;max-width:220px}
strong{color:var(--ink)}
section{margin-top:20px;padding:22px 24px;background:var(--paper);border:1px solid var(--line);border-radius:15px}
.key{justify-content:flex-start;gap:5px 18px;margin-top:12px;font-size:13px}
.key span{display:inline-flex;align-items:center;gap:6px}
.key i{width:19px;height:3px;background:var(--teal)}
.key .band{height:12px;background:#c7e4da}
.key .pick{height:12px;background:#f8dfae;border-inline:1px solid #995a0b}
.key .ray{background:var(--blue)}
canvas{display:block;width:100%;height:250px;margin:12px 0 0}
#overview{touch-action:pan-y;cursor:crosshair}
#profileReadout{display:block;min-height:36px;border-top:1px solid var(--line);padding-top:10px;font-size:14px}
.controls{align-items:flex-end;gap:14px;margin:18px 0;display:grid;grid-template-columns:1.1fr .85fr 2fr}
label{font-size:13px;color:#3c5a52;font-weight:600;display:block;min-width:0}
select,input{display:block;width:100%;height:42px;font:inherit;font-size:15px;color:var(--ink);accent-color:var(--teal);margin:5px 0 0}
select{background:white;border:1px solid #bccdc5;padding:0 8px;border-radius:8px}
input{cursor:pointer;margin-top:5px}
input:focus-visible,select:focus-visible{outline:3px solid #d49f41;outline-offset:2px}
#stationValue{float:right;color:var(--teal)}
#result{background:#e8efef;border-radius:10px;padding:14px 16px;gap:6px 20px}
#result strong{display:block;font-size:clamp(22px,3vw,30px);letter-spacing:-.025em}
#result p{max-width:40ch;color:#324f4d}
#detail{height:225px}
#summary{margin-top:13px;border-top:1px solid var(--line);padding:12px 0 3px;color:var(--ink)}
#comparison{margin-top:5px}
#worst{font:inherit;font-size:14px;font-weight:600;background:var(--teal);border:0;border-radius:8px;color:white;min-height:42px;margin-top:10px;padding:8px 14px;cursor:pointer}
#limit{margin-top:5px;color:#794310}
footer{margin-top:18px;font-size:13px}
footer p{font-size:inherit;margin-top:8px}
[hidden]{display:none!important}
@media(max-width:640px){
main{padding:14px 10px 24px}header{gap:4px 8px;font-size:11px}h1{margin-top:16px}
.intro p{font-size:14px}.intro label{flex:1 1 175px}section{padding:16px 12px;margin-top:14px}
.controls{grid-template-columns:1.2fr 1fr;gap:10px}.controls label:last-child{grid-column:1/-1}
.key{font-size:12px;gap:6px 12px}canvas{height:226px}#profileReadout{min-height:50px}
}
@media print{body{background:white}main{padding:0}section,figure{break-inside:avoid}}
</style>
</head>
<body>
<main>
<header><b>GRRR &nbsp; / &nbsp; Gray County, Kansas</b><span>Research pilot &nbsp; · &nbsp; @@ID@@</span></header>
<h1>@@LABEL@@ · Relative terrain profile</h1>
<div class="intro"><p>The west end sets the zero reference for each profile. Change the assumed relative error to see how it affects the results.
<strong>Local accuracy is unverified.</strong></p>
<label>Relative error scenario<select id="allowance"></select></label>
<label id="offsetBox">Grid offset<select id="offset"></select></label></div>
<noscript><p>Open this file in a browser with JavaScript enabled to inspect the profile.</p></noscript>
<section>
<div class="row"><h2>Height relative to the west end</h2><small>@@LENGTH@@ ft along the grid</small></div>
<p id="change" aria-live="polite"></p>
<div class="key"><span><i></i>Terrain midpoint</span><span><i class="band"></i>Pixel range + allowance</span>
<span id="pickKey"><i class="pick"></i>Selected section</span></div>
<figure>
<canvas id="overview" role="img" aria-label="Full relative terrain profile. Vertical units and grid stations are in feet."></canvas>
<figcaption><output id="profileReadout"></output></figcaption>
</figure>
<label>Inspect a terrain interval <input id="sample" type="range" min="0" step="1"></label>
</section>
<section id="study">
<div class="row"><h2>Terrain along a sight line</h2>
<label id="targetBox">Target height<select id="target"><option value="2">2 ft · Object</option><option value="3.5">3.5 ft · Driver’s eyes</option></select></label></div>
<div class="controls">
<label>Direction<select id="direction"></select></label>
<label>View distance<select id="distance"></select></label>
<label>Observer station <output id="stationValue"></output><input id="station" type="range" min="0" step="1"></label>
</div>
<div class="row" id="result" aria-live="polite">
<div><small>Minimum modeled clearance</small><strong id="bounds"></strong></div>
<p id="interpretation"></p>
</div>
<div class="key"><span><i class="ray"></i>Illustrative sight line</span><span id="ends"></span></div>
<canvas id="detail" role="img" aria-label="Selected section with a sight line from the observer to the target."></canvas>
<p>The line connects a 3.5 ft eye and a <span id="targetLabel">2 ft</span> target above the terrain midpoints. The calculation includes the terrain intervals and the relative allowance once. All stations increase from left to right.</p>
<p id="summary"></p>
<p id="comparison"></p>
<p id="limit">At ±2 ft, the allowance equals the target height. This conservative model cannot establish a positive minimum at that setting.</p>
<button id="worst" type="button">Inspect smallest margin across offsets</button>
</section>
<footer>
<p id="offsetNote"><strong>Grid offsets</strong> shift the full profile left (+) or right (−) when facing east. Each profile uses its own west end as zero. The offsets are separate sampling scenarios, independent of surveyed lane positions.</p>
<p><strong>How much error did we observe?</strong> @@OBSERVED@@
The road calculation retains the full range of touched cells.</p>
<p><strong>How far can we apply that result?</strong> None of the pairs spanned the 250–645 ft sight lines. The grid and project checkpoints use different horizontal reference labels. The three allowances are sensitivity tests. Local accuracy at these distances remains unknown.</p>
<p><strong>Source</strong> · USGS 3DEP 1 m FordGray elevation tile x37y421, project report 18073 (Table 13) and the GRRR NG911 road centerline.
Distances follow a straight chord on the projected grid. Grid distances lack a ground-scale correction. The plot exaggerates height. All values use international feet.</p>
<p>The road position and lane alignment are unverified. The vertical ranges describe sensitivity to an assumed error in the elevation difference. Vegetation, structures and subsequent grading can change the view. These terrain examples cannot establish roadway safety or design compliance.</p>
</footer>
</main>
<script id="values" type="application/json">@@DATA@@</script>
<script>
"use strict";
const [lengthFt, initialAllowance, traces] = JSON.parse(document.getElementById("values").textContent);
const el = id => document.getElementById(id);
const fmt = (n,d=1) => n.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});
const station = n => fmt(n,Math.abs(n-Math.round(n))<1e-6?0:1)+" ft";
const span = (lo,hi) => fmt(Math.floor(100*lo)/100,2)+" to "+fmt(Math.ceil(100*hi)/100,2)+" ft";
const middle = p => p && p[2]!==null ? (p[2]+p[3])/2 : null;
const sorted = items => [...new Set(items)].sort((a,b)=>a-b);
const xAt = ray => ray[0]==="forward" ? ray[2] : lengthFt-ray[2];
const targetAt = ray => ray[0]==="forward" ? ray[2]+ray[1] : lengthFt-ray[2]-ray[1];
let [profile,rays]=traces[0];
let targetHeight=2;
el("targetBox").hidden=!traces[0][2].length;
el("target").value="2";
let options=[], active=null, scale=null, allowance=initialAllowance, worst=null;
function indexAt(x){
  let lo=0, hi=profile.length-1;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(profile[mid][1]<x) lo=mid+1; else hi=mid;
  }
  const [a,b]=profile[lo];
  return x>=a-1e-6 && x<=b+1e-6 ? lo : -1;
}
function choices(select, values, label){
  const prior=select.value;
  select.replaceChildren(...values.map(v=>new Option(label(v),String(v))));
  if(values.some(v=>String(v)===prior))select.value=prior;
  select.disabled=values.length<2;
}
function ticks(approx){
  const base=10**Math.floor(Math.log10(approx));
  return [1,2,2.5,5,10].find(v=>v*base>=approx)*base;
}
function plot(id,a,b,ray){
  const canvas=el(id), w=canvas.clientWidth, h=canvas.clientHeight;
  if(w<120 || h<100)return;
  const dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  const ctx=canvas.getContext("2d");
  ctx.scale(dpr,dpr);
  const left=43, right=w-14, top=27, bottom=h-42;
  const rows=profile.filter(p=>p[1]>a && p[0]<b && p[2]!==null);
  let low=Infinity,high=-Infinity;
  for(const p of rows){
    low=Math.min(low,p[2]-allowance);high=Math.max(high,p[3]+allowance);
  }
  if(!rows.length){low=-1; high=1;}
  const origin=ray?xAt(ray):0, target=ray?targetAt(ray):0;
  const eye=middle(profile[indexAt(origin)]),obj=middle(profile[indexAt(target)]);
  const showRay=ray && ray[3]!==null && eye!==null && obj!==null;
  if(showRay)high=Math.max(high,eye+3.5,obj+targetHeight);
  if(!ray){low=Math.min(0,low);high=Math.max(0,high);}
  const step=ticks(Math.max(.05,(high-low)/5));
  low=Math.floor(low/step)*step;high=Math.ceil(high/step)*step;
  if(high===low)high+=step;
  const x=s=>left+(s-a)/(b-a)*(right-left), y=z=>bottom-(z-low)/(high-low)*(bottom-top);
  const line=(a,b,c,d,color,width=1)=>{
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();
  };
  const text=(str,x,y,align="center",color="#516861")=>{
    ctx.textAlign=align;ctx.fillStyle=color;ctx.fillText(str,x,y);
  };
  ctx.font="12px system-ui,sans-serif";
  text("Δ ft",left-9,top-12,"right");
  if(!ray && active){
    const l=Math.min(xAt(active),targetAt(active)),r=Math.max(xAt(active),targetAt(active));
    ctx.fillStyle="#fbe9c9";ctx.fillRect(x(l),top,x(r)-x(l),bottom-top);
    for(const s of [l,r])line(x(s),top,x(s),bottom,"#ae6710");
  }
  for(let i=0;i<=Math.round((high-low)/step);i++){
    const v=low+i*step;
    line(left,y(v),right,y(v),Math.abs(v)<1e-9?"#8b9f94":"#d9e1dc");
    text(String(+v.toFixed(3)),left-8,y(v)+4,"right");
  }
  const dx=ticks((b-a)*76/(right-left));
  for(let s=Math.ceil(a/dx)*dx;s<b;s+=dx){
    if(x(s)-left<56 || right-x(s)<56)continue;
    line(x(s),top,x(s),bottom,"#e3e8e4");
    text(fmt(s,0),x(s),bottom+17);
  }
  text(fmt(a,1),left,bottom+17,"left");text(fmt(b,1),right,bottom+17,"right");
  text("Grid station (ft)",(left+right)/2,h-3);
  // Draw piecewise constant bands and midpoints. Never bridge a missing interval.
  ctx.fillStyle="#bee1d6";
  ctx.beginPath();
  for(const [u,v,l,r] of rows)
    ctx.rect(x(Math.max(u,a)),y(r+allowance),x(Math.min(v,b))-x(Math.max(u,a)),y(l-allowance)-y(r+allowance));
  ctx.fill();
  ctx.strokeStyle="#125d4e";ctx.lineWidth=1.8;ctx.beginPath();
  let end=null;
  for(const p of rows){
    const u=x(Math.max(p[0],a)),v=x(Math.min(p[1],b)),z=y(middle(p));
    if(end===p[0])ctx.lineTo(u,z);else ctx.moveTo(u,z);
    ctx.lineTo(v,z);end=p[1];
  }
  ctx.stroke();
  if(!ray){
    scale={left,right};
    const p=profile[+el("sample").value], s=x((p[0]+p[1])/2);
    ctx.setLineDash([3,3]);line(s,top,s,bottom,"#394e4b");ctx.setLineDash([]);
    if(p[2]!==null){
      ctx.beginPath();ctx.arc(s,y(middle(p)),4,0,2*Math.PI);ctx.fillStyle="#123e33";ctx.fill();
      ctx.strokeStyle="#fff";ctx.lineWidth=1.5;ctx.stroke();
    }
  } else if(showRay){
    line(x(origin),y(eye+3.5),x(target),y(obj+targetHeight),"#225692",2.5);
    for(const [s,z,ht,label] of [[origin,eye,3.5,"Eye"],[target,obj,targetHeight,"Target"]]){
      line(x(s),y(z),x(s),y(z+ht),"#225692",1.3);
      ctx.beginPath();ctx.arc(x(s),y(z+ht),4,0,2*Math.PI);ctx.fillStyle="#225692";ctx.fill();
      text(label,x(s),top-9,s===a?"left":"right","#225692");
    }
  }else{
    text("Incomplete terrain",(left+right)/2,top-9);
  }
}
function inspect(){
  const end=profile.at(-1);
  el("change").textContent=end[2]===null?"The end-to-end change is unknown.":
    "West to east · "+fmt(middle(end),2)+" ft modeled change. With the selected allowance, "+span(end[2]-allowance,end[3]+allowance)+".";
  const p=profile[+el("sample").value];
  const s=fmt(p[0],2)+"–"+fmt(p[1],2)+" ft";
  const text="Station "+s+"  ·  "+(p[2]===null?"Missing terrain":"Relative height "+span(p[2]-allowance,p[3]+allowance));
  el("sample").setAttribute("aria-valuetext",text);
  el("profileReadout").textContent=text;
  plot("overview",0,lengthFt,null);
}
function compare(){
  const list=Object.entries(traces);
  el("comparison").hidden=el("worst").hidden=list.length===1;
  if(list.length===1)return;
  const cases=[0,0,0,0];
  worst=null;
  for(let i=0;i<rays.length;i++){
    let lo=Infinity,hi=-Infinity,known=true;
    for(const [key,tr] of list){
      const r=tr[targetHeight===2?1:2][i];
      if(r[3]===null){known=false;continue;}
      lo=Math.min(lo,r[3]-allowance);hi=Math.max(hi,r[4]+allowance);
      if(!worst || r[3]<worst.ray[3])worst={key,ray:r};
    }
    cases[!known?3:lo>1e-9?0:hi< -1e-9?1:2]++;
  }
  el("comparison").textContent="Across all "+list.length+" offsets, "+cases[0]+
    " of "+rays.length+" lines stay positive, "+cases[1]+" stay negative, "+
    cases[2]+" span zero and "+cases[3]+" lack data.";
  el("worst").hidden=!worst || cases[3]>0;
}
function show(){
  active=options[+el("station").value]||null;
  inspect();
  if(!active)return;
  const low=active[3]===null?null:active[3]-allowance;
  const high=active[4]===null?null:active[4]+allowance;
  const origin=xAt(active), target=targetAt(active);
  el("stationValue").textContent=station(origin);
  el("station").setAttribute("aria-valuetext",station(origin));
  el("ends").textContent="Eye at "+station(origin)+" → target at "+station(target);
  el("bounds").textContent=low===null?"Unknown":span(low,high);
  el("interpretation").textContent=low===null?"This section lacks complete terrain data.":
    low>1e-9?"The modeled line stays above the terrain throughout this range.":
    high< -1e-9?"The modeled line intersects the terrain throughout this range.":
    "The range includes zero. Terrain contact is uncertain.";
  const counts=[0,0,0,0];
  for(const r of rays)counts[r[3]===null?3:r[3]-allowance>1e-9?0:r[4]+allowance< -1e-9?1:2]++;
  el("summary").textContent="Across "+rays.length+" modeled lines on this profile, "+
    counts[0]+" have positive clearance, "+counts[1]+" have negative clearance, "+
    counts[2]+" include zero and "+counts[3]+" lack data.";
  el("limit").hidden=allowance!==2 || targetHeight!==2;
  compare();
  plot("detail",Math.min(origin,target),Math.max(origin,target),active);
}
function selectDistance(){
  const old=active?xAt(active):0;
  options=rays.filter(r=>r[0]===el("direction").value && r[1]===+el("distance").value)
              .sort((a,b)=>xAt(a)-xAt(b));
  const slider=el("station");
  slider.max=String(options.length-1);slider.disabled=options.length<2;
  slider.value=String(options.reduce((k,r,i)=>Math.abs(xAt(r)-old)<Math.abs(xAt(options[k])-old)?i:k,0));
  show();
}
function selectDirection(){
  const rows=rays.filter(r=>r[0]===el("direction").value);
  choices(el("distance"),sorted(rows.map(r=>r[1])),station);
  selectDistance();
}
choices(el("allowance"),sorted([.5,1,2,initialAllowance]),n=>"±"+station(n));
el("allowance").value=String(initialAllowance);
el("allowance").addEventListener("change",()=>{allowance=+el("allowance").value;show()});
const keys=sorted(Object.keys(traces).map(Number));
choices(el("offset"),keys,n=>n===0?"0 m · Center":(n>0?"+":"")+n+" m · "+(n>0?"Left":"Right"));
el("offset").value="0";
el("offsetBox").hidden=el("offsetNote").hidden=keys.length===1;
el("worst").addEventListener("click",()=>{
  if(!worst)return;
  const {key,ray}=worst;
  el("offset").value=key;
  [profile,rays]=[traces[key][0],traces[key][targetHeight===2?1:2]];
  el("sample").max=String(profile.length-1);
  el("sample").value=String(Math.max(0,indexAt(xAt(ray))));
  el("direction").value=ray[0];
  active=ray;
  choices(el("distance"),sorted(rays.filter(r=>r[0]===ray[0]).map(r=>r[1])),station);
  el("distance").value=String(ray[1]);
  selectDistance();
  el("study").scrollIntoView({block:"start"});
});
el("target").addEventListener("change",()=>{
  targetHeight=+el("target").value;
  el("targetLabel").textContent=station(targetHeight);
  rays=traces[el("offset").value][targetHeight===2?1:2];
  selectDirection();
});
el("offset").addEventListener("change",()=>{
  const old=profile[+el("sample").value];
  const trace=traces[el("offset").value];
  profile=trace[0];rays=trace[targetHeight===2?1:2];
  el("sample").max=String(profile.length-1);
  el("sample").value=String(Math.max(0,indexAt((old[0]+old[1])/2)));
  if(rays.length)selectDirection();else inspect();
});
el("sample").max=String(profile.length-1);el("sample").value=String(profile.length-1);
el("sample").addEventListener("input",inspect);
el("overview").addEventListener("pointerdown",e=>{
  if(!scale)return;
  const pos=(e.clientX-el("overview").getBoundingClientRect().left-scale.left)/(scale.right-scale.left);
  const i=indexAt(Math.max(0,Math.min(1,pos))*lengthFt);
  if(i>=0){el("sample").value=String(i);inspect();}
});
if(rays.length){
  choices(el("direction"),["forward","reverse"].filter(v=>rays.some(r=>r[0]===v)),
          v=>v==="forward"?"Eastbound →":"← Westbound");
  el("direction").addEventListener("change",selectDirection);
  el("distance").addEventListener("change",selectDistance);
  el("station").addEventListener("input",show);
  selectDirection();
}else{
  el("study").hidden=true;el("pickKey").hidden=true;inspect();
}
window.addEventListener("resize",show);
window.addEventListener("beforeprint",show);
</script>
</body>
</html>"""


if __name__ == "__main__":
    from pathlib import Path
    import sys
    directory, dest = map(Path, sys.argv[1:])
    profiles = {i: json.loads((directory / f"relative_{i}.json").read_bytes())
                for i in (-4, -2, 0, 2, 4)}
    evidence = [json.loads((directory.parent / name).read_bytes())
                for name in ("checkpoints.json", "samples.json")]
    dest.write_text(render(profiles[0], profiles, evidence), encoding="utf-8")
