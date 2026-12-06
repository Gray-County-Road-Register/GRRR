"""Run from GRRR with the path to a checked-out Gray County Watch archive."""
from pathlib import Path
from datetime import date
from decimal import Decimal
from collections import defaultdict
import re
import sys

archive = Path(sys.argv[1])
base = "https://xxdccole.github.io/gray-county-watch/docs"
budget = Decimal("4366000")
months = defaultdict(list)
for path in sorted((archive / "text/2026").glob("*/minutes.txt")):
    day = date.fromisoformat(path.parent.name)
    text = path.read_text(encoding="utf8")
    rows = re.findall(r"^[ \t]*Road & Bridge[ \t]+\$?([\d,]+\.\d\d)[ \t]*$", text, re.M)
    if not rows and not re.search(r"payments by funds|road & bridge\s+\$?[\d,]+\.", text, re.I):
        continue
    if len(rows) != 1 or "Payments by funds" not in text or not (archive / f"docs/2026/{day}/minutes.pdf").exists():
        raise ValueError(f"Review the fund table and PDF for {day}")
    months[day.month].append((day, Decimal(rows[0].replace(",", ""))))

if not months:
    raise ValueError("No fund entries found")
totals = {m: sum(x for _, x in items) for m, items in months.items()}
total = sum(totals.values())
latest = max(d for items in months.values() for d, _ in items)
rows = []
for m in range(1, 13):
    label = date(2026, m, 1).strftime("%B")
    if m not in totals:
        rows.append(f'<tr><th scope="row">{label}</th><td colspan="2">Awaiting minutes</td></tr>')
        continue
    links = "".join(f'<a href="{base}/2026/{d}/minutes.pdf">{d:%b} {d.day} · ${x:,.2f}</a>' for d, x in months[m])
    width = totals[m] / max(totals.values()) * 100
    rows.append(f'<tr><th scope="row">{label}</th><td><strong>${totals[m]:,.2f}</strong><i style="width:{width:.2f}%" aria-hidden="true"></i></td><td>{links}</td></tr>')

page = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>2026 Road &amp; Bridge budget | Gray County Road Registry</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;font:16px/1.5 system-ui,sans-serif;color:#26341d;background:#f4f1e9;font-variant-numeric:tabular-nums}}
main,nav{{width:min(960px,94%);margin:auto}}header{{background:#23371b}}nav{{display:flex;justify-content:space-between;padding:14px 0}}nav a{{color:#fffdf6}}a{{color:#375c22;text-underline-offset:3px}}a:hover{{text-decoration-thickness:2px}}
h1{{font-size:clamp(1.65rem,4vw,2.65rem);line-height:1.15;margin:1.8rem 0 .6rem}}h2{{margin:1.5rem 0 .25rem}}p{{margin:.45rem 0 1rem}}
.figures{{display:grid;grid-template-columns:1fr 1fr;gap:1rem}}.figures div,section{{background:#fffdf6;border:1px solid #d4cebc;border-radius:12px;padding:clamp(12px,2vw,22px)}}.figures b{{display:block;font-size:clamp(1.55rem,4vw,2.2rem)}}.figures div:first-child{{background:#314c22;color:white}}
table{{border-collapse:collapse;width:100%;text-align:left}}th,td{{padding:.65rem .4rem;border-bottom:1px solid #ddd8ca}}thead{{color:#536249;font-size:.87rem}}td:nth-child(2){{width:35%}}td a{{display:inline-block;margin-right:1rem;padding:.25rem 0}}i{{background:#a85012;height:5px;border-radius:3px;display:block;margin-top:5px}}section{{margin:1rem 0 2rem}}section h2{{margin-top:0}}
@media(max-width:680px){{.figures{{grid-template-columns:1fr;gap:.5rem}}table{{font-size:.87rem}}th,td{{padding:.65rem .15rem}}td a{{display:block;margin:0;font-size:.8rem}}td:nth-child(2){{width:33%}}nav{{font-size:.85rem}}}}
@media(max-width:420px){{td a{{font-size:.75rem}}table{{font-size:.79rem}}}}
</style></head><body>
<header><nav><a href="./">← GRRR home</a><a href="./#explore">Explore the road map</a></nav></header>
<main><h1>2026 Road &amp; Bridge budget</h1>
<p>Gray County, Kansas · Board of County Commissioners (BOCC) minutes through {latest:%B} {latest.day}, 2026</p>
<div class="figures"><div>Adopted annual budget<b>${budget:,.0f}</b></div><div>Payments listed in the minutes<b>${total:,.2f}</b></div></div>
<p>Reported payments equal {total / budget:.1%} of the annual budget. The minutes list payroll separately, so this comparison cannot establish the fund’s remaining balance.</p>
<h2>Monthly expenses</h2><p>Each date links to the meeting minutes (PDF). Bars compare each month with the highest monthly total shown.</p>
<table aria-label="Road and Bridge fund payments by meeting month"><thead><tr><th>Month</th><th>Payments</th><th>Meeting minutes</th></tr></thead>
<tbody>{chr(10).join(rows)}</tbody></table>
<section><h2>How the figures are counted</h2>
<p>Commissioners <a href="{base}/2025/2025-08-29/minutes.pdf">approved the budget on August 29, 2025</a>. The <a href="https://admin.ks.gov/browse/files/c4ef63ed7e93430c9f7c1101d997437a/download#page=11">adopted county budget filed with Kansas</a> gives the Road &amp; Bridge spending limit on printed page 7.</p>
<p>Each month adds the Road &amp; Bridge entries in the payments by fund tables by meeting date. Separate funds, countywide payroll and purchase approvals are excluded. A month awaiting minutes has no verified amount yet.</p>
<a href="https://xxdccole.github.io/gray-county-watch/">Browse the Gray County Watch archive</a></section></main></body></html>
"""
Path("budget.html").write_text(page, encoding="utf8", newline="\n")
