"""Read-only check of GCW's 2024 actual and 2026 warrant tables against GRRR.

Run python backend/reconcile_road_budget.py /path/to/gcw/data/budget.json
from a checkout containing the October 30 GRRR snapshot. Output is aggregate only.
"""
from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

REVISION = "8b0ec9e3a0bae5abcfde9796ed63ef9d9e58f5bd"
DIGEST = "388fc0184ab1f1a7b20fa5d6a2a02fe307b7ffa782438c25bd92de2092ac460c"
FUND = "Road & Bridge"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def unique(pairs):
    result = {}
    for name, value in pairs:
        check(name not in result, "Duplicate JSON key")
        result[name] = value
    return result


def fund_amounts(budgets, year, basis):
    source = budgets[str(year)]
    fund, detail = source["funds"][FUND], source["detail"][FUND]
    if basis == "actual":
        check(fund["actual_source_year"] == detail["actual_source_year"] == 2026,
              "Unexpected actual source vintage")
    amounts = {}
    for row in detail[basis]:
        label, amount = row["label"], row["amount"]
        check(isinstance(label, str) and label.strip() and label not in amounts
              and type(amount) is int, "Bad fund detail or duplicate line")
        amounts[label] = amount
    total = fund["actual" if basis == "actual" else "authority"]
    check(amounts and type(total) is int and total == sum(amounts.values()),
          "Fund detail differs from control total")
    return amounts, total


def table_payments(meetings):
    payments, numbers, ranges, warnings = {}, set(), [], {}
    for m in sorted(meetings, key=lambda item: item["date"]):
        day = m["date"]
        if date.fromisoformat(day).year != 2026:
            continue
        check(day not in payments and m["id"] == "bocc-" + day, "Duplicate or bad meeting")
        check(len(m["warrants"]) == 1, f"Review warrant table count {day}")
        table = m["warrants"][0]
        check(table["complete"] is True, f"Incomplete table {day}")
        values = {}
        for row in table["rows"]:
            fund, cents = row["fund"], row["cents"]
            check(isinstance(fund, str) and fund.strip() == fund and fund and fund not in values
                  and type(cents) is int and cents >= 0, f"Bad or duplicate fund row {day}")
            values[fund] = cents
        check(FUND in values and type(table["total_cents"]) is int
              and sum(values.values()) == table["total_cents"], f"Table mismatch {day}")
        payments[day] = values[FUND]
        match = re.fullmatch(r"#(\d+)\s*-\s*#(\d+)", table["warrant_numbers"])
        check(match, f"Unrecognized range {day}")
        lo, hi = map(int, match.groups())
        check((lo, hi) not in numbers, f"Repeated warrant range {day}")
        numbers.add((lo, hi))
        if lo > hi:
            warnings[day] = "reversed range"
        elif any(lo <= b and hi >= a for a, b in ranges):
            warnings[day] = "overlap with earlier range"
        if lo <= hi:
            ranges.append((lo, hi))
    return payments, warnings


def reconcile(data, page):
    check(type(data["schema"]) is int and data["schema"] == 1, "Unexpected GCW schema")
    lines, actual = fund_amounts(data["budgets"], 2024, "actual")
    check(set(lines) == {"Highways and Streets", "Transfer to Special Highway", "Reimbursed Expense"}
          and lines["Reimbursed Expense"] <= 0 and lines["Transfer to Special Highway"] >= 0,
          "Review 2024 category or sign")
    _, authority = fund_amounts(data["budgets"], 2026, "adopted")
    check(f'Adopted annual budget<b>${authority:,}</b>' in page, "GRRR authority mismatch")
    payments, flags = table_payments(data["meetings"])
    shown = {}
    for day, amount in re.findall(r'/docs/2026/(2026-\d\d-\d\d)/minutes\.pdf">[^<]*? · \$([\d,]+\.\d\d)</a>', page):
        check(day not in shown, "Duplicate GRRR payment")
        shown[day] = int(amount.replace(",", "").replace(".", ""))
    check(len(shown) == 20 and max(shown) == "2026-10-30" and
          set(payments) == set(shown) | {"2026-11-16"} and
          all(payments[d] == v for d, v in shown.items()), "GRRR meeting coverage or value changed")
    subtotal = sum(shown.values())
    check(f'Payments listed in the minutes<b>${subtotal//100:,}.{subtotal%100:02d}</b>' in page,
          "GRRR payment total mismatch")
    return {"actual2024Dollars": actual, "actual2024LinesDollars": lines,
            "adopted2026Dollars": authority, "listedThroughOct30Cents": subtotal,
            "nov16Cents": payments["2026-11-16"], "listedThroughNov16Cents": sum(payments.values()),
            "tables": len(payments), "warrantRangeReview": flags,
            "transactionsVerified": False, "maintenanceOnlyCost": None,
            "segmentAllocation": None, "remainingBalance": None}


def read(raw, page):
    check(sha256(raw).hexdigest() == DIGEST, "Different GCW snapshot. Review before repinning.")
    return {"gcwRevision": REVISION, "gcwSHA256": DIGEST,
            **reconcile(json.loads(raw, object_pairs_hook=unique), page)}


if __name__ == "__main__":
    page = Path(__file__).resolve().parents[1] / "budget.html"
    print(json.dumps(read(Path(sys.argv[1]).read_bytes(), page.read_text(encoding="utf8")), indent=2))
